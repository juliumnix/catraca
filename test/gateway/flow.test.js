import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buyArgs, client, jobsOf, newEvent, P, statusOf, waitFor } from './util.js';

// Com GATEWAY_DELAY_SCALE = 0.001 os atrasos do brief viram milissegundos; o worker roda de verdade (start = true).
let t;
let purchases;
let seats;
before(async () => {
  t = await setupTestApp({ start: true });
  purchases = t.ctx.services.purchases;
  seats = t.ctx.services.seats;
});
after(async () => {
  await t.close();
});

const buy = async (eventId, cardNumber) => (await purchases.purchase(buyArgs(eventId, { cardNumber }))).ticket;
const until = (ticketId, status) => waitFor(async () => (await statusOf(t, ticketId)) === status, { what: `${ticketId} → ${status}` });

test('F04-A1 (R08, F04-C01): final 0001 devolve pending e vira confirmed sozinho; a vaga continua ocupada', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const ticket = await buy(event.id, '4000000000000001');
  assert.equal(ticket.status, 'pending');
  await until(ticket.id, 'confirmed');
  assert.equal(await seats.available(event.id), 2);
  // o worker marca `processed_at` DEPOIS de liquidar (mesma transação do ciclo): espera o commit em vez de supor que já ocorreu
  await waitFor(async () => (await jobsOf(t, ticket.id))[0]?.processed_at, { what: 'job marcado como processado' });
  const jobs = await jobsOf(t, ticket.id);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].outcome, 'approved');
});

test('F04-A1 (R08, F04-C02): finais 0002 e outros (0009, 0000) viram declined e a vaga volta', async () => {
  const event = await newEvent(t, { capacity: 3 });
  for (const card of ['4000000000000002', '4000000000000009', '4000000000000000']) {
    const ticket = await buy(event.id, card);
    assert.equal(ticket.status, 'pending');
    await until(ticket.id, 'declined');
    assert.equal((await jobsOf(t, ticket.id))[0].outcome, 'declined');
  }
  assert.equal(await seats.available(event.id), 3);
});

test('F04-A1 (R08, F04-C02): final de 4 dígitos ≠ 0001..0004 (1111, 0011, 0013, 4444, cartões de teste) recusa e a vaga volta', async () => {
  const cards = ['4111111111111111', '4000000000000011', '4000000000000013', '5555555555554444', '4242424242424242', '4000000000000021'];
  const event = await newEvent(t, { capacity: cards.length });
  const ids = [];
  for (const card of cards) ids.push((await buy(event.id, card)).id);
  assert.equal(await seats.available(event.id), 0, 'pendentes ocupam vaga');
  for (const id of ids) {
    await until(id, 'declined');
    const [job] = await jobsOf(t, id);
    assert.equal(job.outcome, 'declined');
  }
  assert.equal(await seats.available(event.id), cards.length, 'recusados devolvem as vagas');
});

test('F04-A1 (R08, F04-C02): o atraso agendado de finais comuns é o rápido (2–5 s), não o lento (escala 1)', async () => {
  const event = await newEvent(t, { capacity: 4 });
  t.ctx.config.gatewayDelayScale = 1;
  try {
    for (const card of ['4000000000000013', '5555555555554444', '4111111111111111', '4000000000000011']) {
      const tk = await buy(event.id, card);
      const { rows } = await t.db.query('SELECT outcome, extract(epoch FROM (due_at - now())) AS s FROM payment_jobs WHERE ticket_id = $1', [tk.id]);
      assert.equal(rows[0].outcome, 'declined', card.slice(-4));
      assert.ok(rows[0].s > 1.5 && rows[0].s <= 5, `${card.slice(-4)}: due_at fora da faixa rápida: ${rows[0].s}`);
    }
  } finally {
    t.ctx.config.gatewayDelayScale = 0.001;
  }
});

test('F04-A1 (R08, F04-C03): finais lentos: 0003 aprova e 0004 recusa (atraso escalado); o job guarda só o desfecho', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const a = await buy(event.id, '4000000000000003');
  const d = await buy(event.id, '4000000000000004');
  await until(a.id, 'confirmed');
  await until(d.id, 'declined');
  assert.equal((await jobsOf(t, a.id))[0].outcome, 'approved');
  assert.equal((await jobsOf(t, d.id))[0].outcome, 'declined');
});

test('F04-A1 (R08, F04-C08): ciclo completo em evento de lotação 1: 0002 recusa e libera a vaga para nova compra; 0001 ocupa', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const refused = await buy(event.id, '4000000000000002');
  assert.equal(await seats.available(event.id), 0);
  await assert.rejects(buy(event.id, '4000000000000001'), { code: 'sold_out' });
  await until(refused.id, 'declined');
  assert.equal(await seats.available(event.id), 1);

  const ok = await buy(event.id, '4000000000000001');
  await until(ok.id, 'confirmed');
  assert.equal(await seats.available(event.id), 0);
  await assert.rejects(buy(event.id, '4000000000000001'), { code: 'sold_out' });
});

test('F04-A2 (R06, F04-C04): a compra pela vitrine responde 302 na hora com o ingresso pending e o desfecho chega depois', async () => {
  // escala 1 (padrão do brief) só neste teste: o ingresso precisa continuar pending logo após a resposta
  const c = client(t);
  const sid = await c.login(P);
  const event = await newEvent(t, { capacity: 2 });
  t.ctx.config.gatewayDelayScale = 1;
  try {
    const started = Date.now();
    const res = await c.post(`/events/${event.id}/buy`, { cardNumber: '4000000000000003' }, sid);
    assert.equal(res.statusCode, 302);
    assert.ok(Date.now() - started < 1_000, 'resposta em menos de 1 s');
  } finally {
    t.ctx.config.gatewayDelayScale = 0.001;
  }
  const { rows } = await t.db.query('SELECT id, status FROM tickets WHERE event_id = $1', [event.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'pending');
  const { rows: due } = await t.db.query('SELECT extract(epoch FROM (due_at - now())) AS s FROM payment_jobs WHERE ticket_id = $1', [rows[0].id]);
  assert.ok(due[0].s > 28 && due[0].s <= 40, `due_at fora da faixa lenta (30–40 s): ${due[0].s}`);
  await new Promise((r) => setTimeout(r, 600)); // alguns ciclos do worker: continua pending até vencer
  assert.equal(await statusOf(t, rows[0].id), 'pending');
});

test('F04-A2 (R06, R08): compra pela web com 0001 aparece em "Meus ingressos" como pending e depois confirmed', async () => {
  const c = client(t);
  const sid = await c.login(P);
  const event = await newEvent(t, { capacity: 2 });
  const res = await c.post(`/events/${event.id}/buy`, { cardNumber: '4000000000000001' }, sid);
  assert.equal(res.statusCode, 302);
  const { rows } = await t.db.query('SELECT id FROM tickets WHERE event_id = $1', [event.id]);
  await until(rows[0].id, 'confirmed');
  const page = await c.get('/my/tickets', sid);
  assert.match(page.body, /data-status="confirmed"/);
});

test('F04-A1 (R08): ingresso sem cartão válido nunca existe (compra rejeitada não agenda job)', async () => {
  const event = await newEvent(t, { capacity: 2 });
  await assert.rejects(purchases.purchase(buyArgs(event.id, { cardNumber: '4000' })), { code: 'invalid_request' });
  const { rows } = await t.db.query('SELECT count(*)::int AS n FROM payment_jobs j JOIN tickets k ON k.id = j.ticket_id WHERE k.event_id = $1', [event.id]);
  assert.equal(rows[0].n, 0);
});

test('F04-A2: um assinante do hook duplicado não duplica o job (ticket_id único)', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const ticket = await buy(event.id, '4000000000000001');
  await t.ctx.services.gateway.submit(ticket.id, '4000000000000002'); // reenvio: ignorado
  await until(ticket.id, 'confirmed');
  const jobs = await jobsOf(t, ticket.id);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].outcome, 'approved');
});

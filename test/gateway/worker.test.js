import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createWorker } from '../../src/modules/gateway/worker.js';
import { buyArgs, jobsOf, newEvent, sleep, statusOf, waitFor } from './util.js';

// Aqui o worker NÃO sobe sozinho (start = false): cada teste dirige os ciclos (`tick`) ou sobe/derruba módulos à mão.
let t;
let purchases;
before(async () => {
  t = await setupTestApp({ config: { gatewayDelayScale: 1 } }); // escala 1: nenhum job vence sozinho durante o teste
  purchases = t.ctx.services.purchases;
});
after(async () => {
  await t.close();
});

const buy = async (eventId, cardNumber = '4000000000000001') => (await purchases.purchase(buyArgs(eventId, { cardNumber }))).ticket;
const makeDue = (ticketId, ms = 0) =>
  t.db.query("UPDATE payment_jobs SET due_at = now() + ($2::double precision * interval '1 millisecond') WHERE ticket_id = $1", [ticketId, ms]);

test('F04-A1 (R08): job que ainda não venceu não é processado; vencido, é', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const ticket = await buy(event.id, '4000000000000001');
  const worker = createWorker(t.ctx);
  await worker.tick();
  assert.equal(await statusOf(t, ticket.id), 'pending');
  assert.equal((await jobsOf(t, ticket.id))[0].processed_at, null);
  await makeDue(ticket.id);
  assert.equal(await worker.tick(), 1);
  assert.equal(await statusOf(t, ticket.id), 'confirmed');
  assert.equal(await worker.tick(), 0); // processado uma vez só
});

test('F04-A3 (R08, F04-C05): reiniciar o app no meio da espera não perde nem duplica: novo app continua e liquida uma vez', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const slow = await buy(event.id, '4000000000000003');
  const fast = await buy(event.id, '4000000000000002');
  await makeDue(slow.id, 600);
  await makeDue(fast.id, 600);

  // app 1 sobe o worker e é derrubado antes do vencimento (simula `docker compose restart app`)
  const app1 = await buildApp({ config: t.ctx.config, db: t.db });
  for (const m of app1.modules) await m.start?.(app1.ctx);
  await sleep(100);
  await app1.app.close(); // chama stop() de cada módulo
  assert.equal(await statusOf(t, slow.id), 'pending');
  assert.equal(await statusOf(t, fast.id), 'pending');

  // app 2 (processo novo, mesmo banco): os jobs persistidos vencem e são liquidados
  const app2 = await buildApp({ config: t.ctx.config, db: t.db });
  for (const m of app2.modules) await m.start?.(app2.ctx);
  try {
    await waitFor(async () => (await statusOf(t, slow.id)) === 'confirmed' && (await statusOf(t, fast.id)) === 'declined', {
      timeoutMs: 6_000,
      what: 'desfecho depois do reinício',
    });
  } finally {
    await app2.app.close();
  }
  for (const id of [slow.id, fast.id]) {
    const jobs = await jobsOf(t, id);
    assert.equal(jobs.length, 1, 'exatamente um job por ingresso');
    assert.ok(jobs[0].processed_at);
  }
});

test('F04-A3 (R08): stop() para o laço (nada é liquidado parado) e start() retoma', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const ticket = await buy(event.id, '4000000000000001');
  const gw = (await import('../../src/modules/gateway/index.js')).default;
  await gw.start(t.ctx);
  await gw.stop(t.ctx);
  await makeDue(ticket.id);
  await sleep(700); // mais de dois ciclos de 250 ms
  assert.equal(await statusOf(t, ticket.id), 'pending', 'parado, não liquida');
  await gw.start(t.ctx);
  try {
    await waitFor(async () => (await statusOf(t, ticket.id)) === 'confirmed', { what: 'retomada após start()' });
  } finally {
    await gw.stop(t.ctx);
  }
  await gw.stop(t.ctx); // idempotente
});

test('F04-A4 (R08, F04-C07): vários workers concorrentes não liquidam o mesmo job duas vezes (FOR UPDATE SKIP LOCKED)', async () => {
  const event = await newEvent(t, { capacity: 40 });
  const tickets = [];
  for (let i = 0; i < 30; i++) tickets.push(await buy(event.id, i % 2 ? '4000000000000001' : '4000000000000002'));
  for (const tk of tickets) await makeDue(tk.id);

  const calls = new Map();
  const real = t.ctx.services.purchases.settleTicket;
  t.ctx.services.purchases.settleTicket = async (id, outcome) => {
    calls.set(id, (calls.get(id) ?? 0) + 1);
    await sleep(15); // segura o lock para forçar a sobreposição entre os workers
    return real(id, outcome);
  };
  try {
    const workers = [createWorker(t.ctx), createWorker(t.ctx), createWorker(t.ctx)];
    const done = await Promise.all(workers.map((w) => w.tick()));
    assert.equal(
      done.reduce((a, b) => a + b, 0) + (await workers[0].tick()) + (await workers[1].tick()),
      30,
      'cada job processado exatamente uma vez no total',
    );
  } finally {
    t.ctx.services.purchases.settleTicket = real;
  }
  assert.equal(calls.size, 30);
  for (const [id, n] of calls) assert.equal(n, 1, `${id} liquidado ${n} vezes`);
  const { rows } = await t.db.query('SELECT count(*)::int AS n FROM payment_jobs j JOIN tickets k ON k.id = j.ticket_id WHERE k.event_id = $1 AND j.processed_at IS NOT NULL', [event.id]);
  assert.equal(rows[0].n, 30);
  assert.equal((await t.db.query("SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status = 'pending'", [event.id])).rows[0].n, 0);
});

test('F04-C09 (XC-11 parte F04, R11): job de ingresso que já não está pending é marcado processado e o status não muda', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const slowApprove = await buy(event.id, '4000000000000003');
  const slowDecline = await buy(event.id, '4000000000000004');
  const refunded = await buy(event.id, '4000000000000001');
  await t.db.query("UPDATE tickets SET status = 'cancelled' WHERE id = ANY($1)", [[slowApprove.id, slowDecline.id]]);
  await t.db.query("UPDATE tickets SET status = 'confirmed' WHERE id = $1", [refunded.id]);
  await t.db.query("UPDATE tickets SET status = 'refunded' WHERE id = $1", [refunded.id]);
  for (const tk of [slowApprove, slowDecline, refunded]) await makeDue(tk.id);

  assert.equal(await createWorker(t.ctx).tick(), 3);
  assert.equal(await statusOf(t, slowApprove.id), 'cancelled');
  assert.equal(await statusOf(t, slowDecline.id), 'cancelled');
  assert.equal(await statusOf(t, refunded.id), 'refunded');
  for (const tk of [slowApprove, slowDecline, refunded]) assert.ok((await jobsOf(t, tk.id))[0].processed_at);
});

test('F04-A3 (R08): falha ao liquidar não perde o job; o próximo ciclo tenta de novo', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const ticket = await buy(event.id, '4000000000000001');
  await makeDue(ticket.id);
  const errors = [];
  const worker = createWorker(t.ctx, { log: { error: (m) => errors.push(m) } });
  const real = t.ctx.services.purchases.settleTicket;
  t.ctx.services.purchases.settleTicket = async () => {
    throw new Error('banco fora do ar');
  };
  try {
    assert.equal(await worker.tick(), 0);
  } finally {
    t.ctx.services.purchases.settleTicket = real;
  }
  assert.equal(errors.length, 1);
  assert.equal(await statusOf(t, ticket.id), 'pending');
  assert.equal((await jobsOf(t, ticket.id))[0].processed_at, null);
  assert.equal(await worker.tick(), 1);
  assert.equal(await statusOf(t, ticket.id), 'confirmed');
});

test('F04 (R08): sem o serviço de compras (F03 ausente) o worker não quebra nem perde o job', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const ticket = await buy(event.id);
  await makeDue(ticket.id);
  const fakeCtx = { ...t.ctx, services: {} };
  const worker = createWorker(fakeCtx, { log: { error() {} } });
  assert.equal(await worker.tick(), 0);
  assert.equal((await jobsOf(t, ticket.id))[0].processed_at, null);
});

import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { createWorker } from '../../src/modules/gateway/worker.js';
import gateway from '../../src/modules/gateway/index.js';
import { buyArgs, jobsOf, newEvent, sleep, statusOf, waitFor } from './util.js';

// F04-C10 (F04-A3, R07/R11): reconciliador de ingressos órfãos (pending sem job em payment_jobs).
// Aqui o worker NÃO sobe sozinho: cada teste chama `reconcile()` direto, salvo o teste do laço.
const GRACE = 30_000;
let t;
let purchases;
before(async () => {
  t = await setupTestApp({ config: { gatewayOrphanGraceMs: GRACE } }); // atrasos do gateway escalados (0.001): jobs normais vencem na hora
  purchases = t.ctx.services.purchases;
});
after(async () => {
  await t.close();
});
beforeEach(async () => {
  t.ctx.config.gatewayOrphanGraceMs = GRACE;
  // isolamento: órfãos que sobraram de um teste anterior não podem ser contados no seguinte
  await t.db.query("UPDATE tickets SET status = 'cancelled' WHERE status = 'pending' AND NOT EXISTS (SELECT 1 FROM payment_jobs j WHERE j.ticket_id = tickets.id)");
});
afterEach(async () => {
  await gateway.stop(t.ctx);
});

const buy = async (eventId, cardNumber = '4000000000000001') => (await purchases.purchase(buyArgs(eventId, { cardNumber }))).ticket;
const available = (eventId) => t.ctx.services.seats.available(eventId);
const setAge = (ticketId, ms) =>
  t.db.query("UPDATE tickets SET created_at = now() - ($2::double precision * interval '1 millisecond') WHERE id = $1", [ticketId, ms]);

// Simula a morte do processo entre o commit da compra e a inserção do job: ingresso pending sem job, com a idade dada.
async function makeOrphan(eventId, ageMs) {
  const ticket = await buy(eventId);
  await t.db.query('DELETE FROM payment_jobs WHERE ticket_id = $1', [ticket.id]);
  await setAge(ticket.id, ageMs);
  assert.equal((await jobsOf(t, ticket.id)).length, 0);
  assert.equal(await statusOf(t, ticket.id), 'pending');
  return ticket;
}

test('F04-C10 (F04-A3, R07): pending sem job e mais velho que a carência vira declined e a vaga volta', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const orphan = await makeOrphan(event.id, GRACE + 5_000);
  assert.equal(await available(event.id), 0, 'o órfão ocupa a única vaga (R07)');
  await assert.rejects(purchases.purchase(buyArgs(event.id)), { code: 'sold_out' });

  const logs = [];
  const worker = createWorker(t.ctx, { log: { warn: (m) => logs.push(m), error: (m) => logs.push(m) } });
  assert.equal(await worker.reconcile(), 1);
  assert.equal(await statusOf(t, orphan.id), 'declined');
  assert.equal(await available(event.id), 1, 'a vaga foi liberada');
  assert.equal((await jobsOf(t, orphan.id)).length, 0, 'o reconciliador não inventa job');
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes(orphan.id));
  assert.ok(!/\d{12,}/.test(logs[0]), 'o log não traz dados de cartão');
  assert.equal(await worker.reconcile(), 0, 'idempotente: nada mais a fazer');

  const again = await buy(event.id); // a vaga liberada vende de novo
  assert.equal(await statusOf(t, again.id), 'pending');
});

test('F04-C10 (R08): pending sem job MAIS NOVO que a carência fica intocado (o hook pode estar inserindo o job)', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const recent = await makeOrphan(event.id, 1_000);
  const almost = await makeOrphan(event.id, GRACE - 10_000);
  const worker = createWorker(t.ctx);
  assert.equal(await worker.reconcile(), 0);
  assert.equal(await statusOf(t, recent.id), 'pending');
  assert.equal(await statusOf(t, almost.id), 'pending');
  assert.equal(await available(event.id), 3);
});

test('F04-C10: a carência é lida a cada ciclo de ctx.config.gatewayOrphanGraceMs (e o padrão é 30 s)', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const orphan = await makeOrphan(event.id, 5_000);
  const worker = createWorker(t.ctx);
  assert.equal(await worker.reconcile(), 0, 'com 30 s ainda é cedo');
  t.ctx.config.gatewayOrphanGraceMs = 1_000;
  assert.equal(await worker.reconcile(), 1, 'baixada a carência, o mesmo worker passa a recusá-lo');
  assert.equal(await statusOf(t, orphan.id), 'declined');

  // sem a chave (ou inválida) vale o padrão de 30 s
  const other = await makeOrphan(event.id, 20_000);
  delete t.ctx.config.gatewayOrphanGraceMs;
  assert.equal(await worker.reconcile(), 0);
  t.ctx.config.gatewayOrphanGraceMs = -5;
  assert.equal(await worker.reconcile(), 0);
  assert.equal(await statusOf(t, other.id), 'pending');
  await setAge(other.id, 31_000);
  assert.equal(await worker.reconcile(), 1);
});

test('F04-C10 (R08): ingresso COM job, processado ou não, nunca é tocado, por mais velho que seja', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const waiting = await buy(event.id, '4000000000000003'); // job lento, ainda não vencido
  await t.db.query("UPDATE payment_jobs SET due_at = now() + interval '1 hour' WHERE ticket_id = $1", [waiting.id]);
  const processed = await buy(event.id, '4000000000000001');
  await t.db.query('UPDATE payment_jobs SET processed_at = now() WHERE ticket_id = $1', [processed.id]); // job processado, ingresso ainda pending
  await setAge(waiting.id, 10 * GRACE);
  await setAge(processed.id, 10 * GRACE);

  assert.equal(await createWorker(t.ctx).reconcile(), 0);
  assert.equal(await statusOf(t, waiting.id), 'pending');
  assert.equal(await statusOf(t, processed.id), 'pending');
  assert.equal((await jobsOf(t, waiting.id)).length, 1);
  assert.equal((await jobsOf(t, processed.id)).length, 1);
});

test('F04-C10 (R11): ingresso confirmed, cancelled, declined ou refunded sem job fica intocado', async () => {
  const event = await newEvent(t, { capacity: 10 });
  const expected = new Map();
  for (const status of ['confirmed', 'cancelled', 'declined', 'refunded']) {
    const tk = await makeOrphan(event.id, 10 * GRACE);
    // qualquer caminho até o status; o que importa é o estado final sem job
    await t.db.query('UPDATE tickets SET status = $2 WHERE id = $1', [tk.id, status]);
    expected.set(tk.id, status);
  }
  assert.equal(await createWorker(t.ctx).reconcile(), 0);
  for (const [id, status] of expected) assert.equal(await statusOf(t, id), status);
});

test('F04-C10: vários workers reconciliando ao mesmo tempo recusam cada órfão uma só vez', async () => {
  const event = await newEvent(t, { capacity: 30 });
  const orphans = [];
  for (let i = 0; i < 25; i++) orphans.push(await makeOrphan(event.id, 2 * GRACE));

  const calls = new Map();
  const real = t.ctx.services.purchases.settleTicket;
  t.ctx.services.purchases.settleTicket = async (id, outcome) => {
    calls.set(id, (calls.get(id) ?? 0) + 1);
    assert.equal(outcome, 'declined');
    await sleep(5);
    return real(id, outcome);
  };
  try {
    const workers = [createWorker(t.ctx), createWorker(t.ctx), createWorker(t.ctx)];
    let total = 0;
    for (let round = 0; round < 3; round++) total += (await Promise.all(workers.map((w) => w.reconcile()))).reduce((a, b) => a + b, 0);
    assert.equal(total, 25, 'cada órfão é contado uma única vez');
  } finally {
    t.ctx.services.purchases.settleTicket = real;
  }
  for (const o of orphans) {
    assert.equal(await statusOf(t, o.id), 'declined');
    assert.equal(calls.get(o.id), 1, `${o.id} recusado ${calls.get(o.id)} vezes`);
  }
  assert.equal(await available(event.id), 30);
});

test('F04-C10: muitos órfãos antigos (acima do lote de 20) são drenados na mesma chamada, com teto por chamada', async () => {
  const event = await newEvent(t, { capacity: 300 });
  const seed = await buy(event.id);
  await t.db.query('DELETE FROM payment_jobs WHERE ticket_id = $1', [seed.id]);
  // 249 órfãos a mais, criados direto no banco (cópia das colunas de um ingresso real), todos com 2 carências de idade
  await t.db.query(
    `INSERT INTO tickets (id, event_id, code, buyer_user_id, buyer_email, channel, status, price_cents, created_at)
     SELECT 'tkt_o' || lpad(g::text, 7, '0'), event_id, 'Q' || translate(lpad(g::text, 7, '0'), '01', 'AB'), buyer_user_id, buyer_email, channel, 'pending', price_cents, now() - interval '60 seconds'
     FROM tickets, generate_series(1, 249) g WHERE id = $1`,
    [seed.id],
  );
  await setAge(seed.id, 2 * GRACE);
  assert.equal(await available(event.id), 300 - 250);

  const worker = createWorker(t.ctx, { log: { warn() {}, error() {} } });
  assert.equal(await worker.reconcile(), 200, 'até 10 lotes de 20 por chamada (teto)');
  assert.equal(await available(event.id), 300 - 50);
  assert.equal(await worker.reconcile(), 50, 'a chamada seguinte termina o resto');
  assert.equal(await available(event.id), 300);
  assert.equal(await worker.reconcile(), 0);
});

test('F04-C10: com o laço rodando, 60 órfãos antigos são drenados em poucos ciclos (não 20 a cada ~5 s)', async () => {
  t.ctx.config.gatewayOrphanGraceMs = 10_000; // varredura a cada 5 s no máximo: sem a repetição do lote seriam 3 varreduras (~10 s)
  const event = await newEvent(t, { capacity: 100 });
  const seed = await buy(event.id);
  await t.db.query('DELETE FROM payment_jobs WHERE ticket_id = $1', [seed.id]);
  await t.db.query(
    `INSERT INTO tickets (id, event_id, code, buyer_user_id, buyer_email, channel, status, price_cents, created_at)
     SELECT 'tkt_p' || lpad(g::text, 7, '0'), event_id, 'P' || translate(lpad(g::text, 7, '0'), '01', 'AB'), buyer_user_id, buyer_email, channel, 'pending', price_cents, now() - interval '60 seconds'
     FROM tickets, generate_series(1, 59) g WHERE id = $1`,
    [seed.id],
  );
  await setAge(seed.id, 60_000);
  assert.equal(await available(event.id), 100 - 60);
  await gateway.start(t.ctx);
  const started = Date.now();
  await waitFor(async () => (await available(event.id)) === 100, { timeoutMs: 8_000, what: '60 órfãos drenados' });
  assert.ok(Date.now() - started < 4_000, `drenagem lenta demais: ${Date.now() - started} ms`);
});

test('F04-C10: falha ao recusar um órfão é logada e não derruba a varredura nem os demais', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const bad = await makeOrphan(event.id, 2 * GRACE);
  const good = await makeOrphan(event.id, 2 * GRACE);
  const errors = [];
  const real = t.ctx.services.purchases.settleTicket;
  t.ctx.services.purchases.settleTicket = async (id, outcome) => {
    if (id === bad.id) throw new Error('banco fora do ar');
    return real(id, outcome);
  };
  try {
    assert.equal(await createWorker(t.ctx, { log: { warn() {}, error: (m) => errors.push(m) } }).reconcile(), 1);
  } finally {
    t.ctx.services.purchases.settleTicket = real;
  }
  assert.equal(errors.length, 1);
  assert.equal(await statusOf(t, bad.id), 'pending');
  assert.equal(await statusOf(t, good.id), 'declined');
});

test('F04-C10 (F04-A1, R08): com o laço rodando, o órfão é recusado e a compra normal continua resolvendo no prazo', async () => {
  t.ctx.config.gatewayOrphanGraceMs = 400;
  const event = await newEvent(t, { capacity: 5 });
  const orphan = await makeOrphan(event.id, 5_000);
  await gateway.start(t.ctx);
  const approve = await buy(event.id, '4000000000000001');
  const decline = await buy(event.id, '4000000000000002');
  const fresh = await makeOrphan(event.id, 0); // criado agora, sem job: só cai depois da carência
  const started = Date.now();
  await waitFor(async () => (await statusOf(t, approve.id)) === 'confirmed' && (await statusOf(t, decline.id)) === 'declined', {
    what: 'compras normais resolvidas pelo worker',
  });
  assert.ok(Date.now() - started < 3_000, 'compra normal resolve em poucos ciclos (atrasos escalados)');
  await waitFor(async () => (await statusOf(t, orphan.id)) === 'declined', { what: 'órfão antigo recusado pelo laço' });
  assert.equal(await statusOf(t, approve.id), 'confirmed', 'a compra normal não foi tocada pelo reconciliador');
  await waitFor(async () => (await statusOf(t, fresh.id)) === 'declined', { timeoutMs: 6_000, what: 'órfão novo recusado só depois da carência' });
  assert.ok(Date.now() - started >= 300, 'o ingresso novo respeitou a carência');
  assert.equal((await jobsOf(t, approve.id))[0].processed_at !== null, true);
  assert.equal(await available(event.id), 4); // sobrou só o confirmado
});

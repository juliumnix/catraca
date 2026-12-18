import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, CARD, P, client, newEvent, sleep, statusOf, waitFor } from './util.js';

// Corrida com o gateway de verdade (XC-11, F07-A3, F07-C03): worker rodando e GATEWAY_DELAY_SCALE pequeno.
// Escala 0.05: 0001/0002 respondem em 0,1–0,25 s; 0003/0004 em 1,5–2 s.
let t;
let c;
let sidA;
before(async () => {
  t = await setupTestApp({ start: true, config: { gatewayDelayScale: 0.05 } });
  c = client(t);
  sidA = await c.login(A);
});
after(async () => {
  await t.close();
});

const buy = async (eventId, cardNumber) =>
  (await t.ctx.services.purchases.purchase({ eventId, channel: 'partner', buyerEmail: P, cardNumber })).ticket;
const job = async (ticketId) => (await t.db.query('SELECT * FROM payment_jobs WHERE ticket_id = $1', [ticketId])).rows[0];
const processed = (ticketId) => waitFor(async () => (await job(ticketId)).processed_at, { timeoutMs: 15_000, what: `job de ${ticketId} processado` });

test('F07-A3 (R11, XC-11, F07-C03): aprovação lenta (0003) que chega depois do cancelamento não revive o ingresso; o confirmado continua refunded', async () => {
  const event = await newEvent(t, { capacity: 5, price: '50,00' });
  const slow = await buy(event.id, '4000000000000003');
  const fast = await buy(event.id, '4000000000000001');
  await waitFor(async () => (await statusOf(t, fast.id)) === 'confirmed', { what: 'T6 confirmado' });
  assert.equal(await statusOf(t, slow.id), 'pending');

  const started = Date.now();
  const res = await c.post(`/organizer/events/${event.id}/cancel`, {}, sidA);
  assert.equal(res.statusCode, 302);
  assert.ok(Date.now() - started < 10_000);
  assert.equal(await statusOf(t, slow.id), 'cancelled');
  assert.equal(await statusOf(t, fast.id), 'refunded');
  assert.equal((await job(slow.id)).processed_at, null, 'o gateway ainda não tinha respondido');

  await processed(slow.id); // a resposta tardia chega e é consumida pelo worker
  assert.equal((await job(slow.id)).outcome, 'approved');
  assert.equal(await statusOf(t, slow.id), 'cancelled');
  assert.equal(await statusOf(t, fast.id), 'refunded');
  assert.equal(await t.ctx.services.seats.available(event.id), 0);
});

test('F07-A3 (R11, XC-11): recusa lenta (0004) depois do cancelamento também não muda o status (continua cancelled, não vira declined)', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const slow = await buy(event.id, '4000000000000004');
  await c.post(`/organizer/events/${event.id}/cancel`, {}, sidA);
  assert.equal(await statusOf(t, slow.id), 'cancelled');
  await processed(slow.id);
  assert.equal((await job(slow.id)).outcome, 'declined');
  assert.equal(await statusOf(t, slow.id), 'cancelled');
});

test('F07-A3 (R11, XC-11): cancelar com respostas rápidas em voo (0001) nunca deixa pending/confirmed; o job consumido depois não reverte', async () => {
  // Disputa direta com o worker: compra, espera um intervalo aleatório curto (dentro da janela de 0,1–0,25 s) e cancela.
  for (let round = 0; round < 6; round++) {
    const event = await newEvent(t, { capacity: 20 });
    const tickets = [];
    for (let i = 0; i < 10; i++) tickets.push(await buy(event.id, CARD));
    await sleep(60 + round * 30); // alguns já confirmaram, outros ainda pendentes
    assert.equal((await c.post(`/organizer/events/${event.id}/cancel`, {}, sidA)).statusCode, 302);
    for (const tk of tickets) await processed(tk.id);
    for (const tk of tickets) assert.match(await statusOf(t, tk.id), /^(cancelled|refunded)$/, `${tk.id} na rodada ${round}`);
    const { rows } = await t.db.query("SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending','confirmed')", [event.id]);
    assert.equal(rows[0].n, 0);
  }
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buyArgs, newEvent } from './util.js';

let t;
let purchases;
let seats;
before(async () => {
  t = await setupTestApp();
  purchases = t.ctx.services.purchases;
  seats = t.ctx.services.seats;
});
after(async () => {
  await t.close();
});

const statusOf = async (id) => (await t.db.query('SELECT status FROM tickets WHERE id = $1', [id])).rows[0].status;

test('F03-A5 (R08, F03-C05): approved leva pending a confirmed e a vaga continua ocupada', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const { ticket } = await purchases.purchase(buyArgs(event.id));
  assert.equal(await purchases.settleTicket(ticket.id, 'approved'), true);
  assert.equal(await statusOf(ticket.id), 'confirmed');
  assert.equal(await seats.available(event.id), 1);
});

test('F03-A5 (R08, F03-C05): declined leva pending a declined e a vaga volta', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const { ticket } = await purchases.purchase(buyArgs(event.id));
  assert.equal(await seats.available(event.id), 0);
  assert.equal(await purchases.settleTicket(ticket.id, 'declined'), true);
  assert.equal(await statusOf(ticket.id), 'declined');
  assert.equal(await seats.available(event.id), 1);
});

test('F03-A5 (F03-C05): só ingresso pending muda; repetir ou chamar em ingresso não pendente não altera nada', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const mk = async () => (await purchases.purchase(buyArgs(event.id))).ticket;

  const approved = await mk();
  await purchases.settleTicket(approved.id, 'approved');
  assert.equal(await purchases.settleTicket(approved.id, 'approved'), false); // idempotente
  assert.equal(await purchases.settleTicket(approved.id, 'declined'), false); // resposta tardia não desfaz
  assert.equal(await statusOf(approved.id), 'confirmed');

  const declined = await mk();
  await purchases.settleTicket(declined.id, 'declined');
  assert.equal(await purchases.settleTicket(declined.id, 'approved'), false);
  assert.equal(await purchases.settleTicket(declined.id, 'declined'), false);
  assert.equal(await statusOf(declined.id), 'declined');

  // cancelado e estornado (F07) também não são pendentes
  const cancelled = await mk();
  await t.db.query("UPDATE tickets SET status = 'cancelled' WHERE id = $1", [cancelled.id]);
  const refunded = await mk();
  await t.db.query("UPDATE tickets SET status = 'confirmed' WHERE id = $1", [refunded.id]);
  await t.db.query("UPDATE tickets SET status = 'refunded' WHERE id = $1", [refunded.id]);
  for (const id of [cancelled.id, refunded.id]) {
    assert.equal(await purchases.settleTicket(id, 'approved'), false);
    assert.equal(await purchases.settleTicket(id, 'declined'), false);
  }
  assert.equal(await statusOf(cancelled.id), 'cancelled');
  assert.equal(await statusOf(refunded.id), 'refunded');

  assert.equal(await purchases.settleTicket('tkt_naoexiste', 'approved'), false);
  assert.equal(await purchases.settleTicket('lixo', 'approved'), false);
  await assert.rejects(purchases.settleTicket((await mk()).id, 'talvez'), { code: 'invalid_request' });
});

test('F03-A5 (R08): respostas simultâneas para o mesmo ingresso: só a primeira altera', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const { ticket } = await purchases.purchase(buyArgs(event.id));
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => purchases.settleTicket(ticket.id, i % 2 ? 'approved' : 'declined')),
  );
  assert.equal(results.filter(Boolean).length, 1);
  const final = await statusOf(ticket.id);
  assert.ok(final === 'confirmed' || final === 'declined');
  assert.equal(await purchases.settleTicket(ticket.id, 'approved'), false);
  assert.equal(await statusOf(ticket.id), final);
});

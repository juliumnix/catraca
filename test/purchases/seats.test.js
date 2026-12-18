import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buyArgs, newEvent } from './util.js';

let t;
before(async () => {
  t = await setupTestApp();
});
after(async () => {
  await t.close();
});

test('F03-A1 (R05, F03-C01): ocupadas = pendentes + confirmados; recusada não conta; cancelado = 0', async () => {
  const { purchases, seats } = t.ctx.services;
  const event = await newEvent(t, { capacity: 3 });
  assert.equal(await seats.occupied(event.id), 0);
  assert.equal(await seats.available(event.id), 3);

  const pending = (await purchases.purchase(buyArgs(event.id))).ticket;
  const confirmed = (await purchases.purchase(buyArgs(event.id))).ticket;
  const declined = (await purchases.purchase(buyArgs(event.id))).ticket;
  assert.equal(await seats.available(event.id), 0); // 3 pendentes ocupam as 3 vagas

  await purchases.settleTicket(confirmed.id, 'approved');
  await purchases.settleTicket(declined.id, 'declined');
  assert.equal(pending.status, 'pending');
  assert.equal(await seats.occupied(event.id), 2);
  assert.equal(await seats.available(event.id), 1);

  const { rows } = await t.db.query("SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending','confirmed')", [event.id]);
  assert.equal(rows[0].n, 2);

  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event.id]);
  assert.equal(await seats.available(event.id), 0);
});

test('F03-A1 (R05): seats aceita o client de uma transação e evento inexistente tem 0 vagas', async () => {
  const { seats } = t.ctx.services;
  const event = await newEvent(t, { capacity: 4 });
  await t.db.withTx(async (client) => {
    assert.equal(await seats.occupied(event.id, client), 0);
    assert.equal(await seats.available(event.id, client), 4);
  });
  assert.equal(await seats.available('evt_inexiste'), 0);
  assert.equal(await seats.occupied('evt_inexiste'), 0);
});

test('F03-A1 (R03, F03-C10): o F02 consome seats.occupied e rejeita lotação abaixo das ocupadas', async () => {
  const { purchases, events } = t.ctx.services;
  const event = await newEvent(t, { capacity: 3 });
  await purchases.purchase(buyArgs(event.id));
  await purchases.purchase(buyArgs(event.id));
  const organizerId = event.organizerId;
  await assert.rejects(events.update(event.id, organizerId, { capacity: '1' }), { code: 'capacity_below_occupied' });
  assert.equal((await events.update(event.id, organizerId, { capacity: '2' })).capacity, 2);
  assert.equal((await events.update(event.id, organizerId, { capacity: '5' })).capacity, 5);
});

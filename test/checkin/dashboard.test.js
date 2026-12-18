import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { dashboard } from '../../src/modules/checkin/dashboard.js';
import { A, client, dash, newEvent, newTicket } from './util.js';

let t;
let c;
let sidA;
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidA = await c.login(A);
});
after(async () => {
  await t.close();
});

test('F06-A3 (R12, R03, R05, F06-C05): painel com ingressos de todos os status e preço vigente na compra', async () => {
  const event = await newEvent(t, { capacity: 3, price: '100,00' });
  const { events } = t.ctx.services;
  const organizerId = event.organizerId;
  await newTicket(t, event.id, { status: 'confirmed' }); // a R$ 100,00
  await events.update(event.id, organizerId, { price: '150,00' });
  await newTicket(t, event.id, { status: 'confirmed', checkedIn: true }); // b R$ 150,00, com check-in
  await t.db.query("UPDATE events SET capacity = 5 WHERE id = $1", [event.id]);
  await newTicket(t, event.id, { status: 'pending' });
  await newTicket(t, event.id, { status: 'declined' });
  await newTicket(t, event.id, { status: 'refunded' });
  await t.db.query('UPDATE events SET capacity = 3 WHERE id = $1', [event.id]);

  const d = await dashboard(t.ctx, event.id);
  assert.deepEqual(d, { confirmed: 2, pending: 1, checkins: 1, available: 0, revenueCents: 25000, refunded: 1 });

  const res = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(dash(res.body), {
    confirmed: '2',
    pending: '1',
    checkins: '1',
    available: '0', // 3 - 1 pendente - 2 confirmados; declinado e estornado não ocupam
    revenue: 'R$ 250,00',
    refunded: '1',
  });
});

test('F06-A3 (R12): evento sem ingressos mostra tudo zerado e vagas = lotação', async () => {
  const event = await newEvent(t, { capacity: 4 });
  const res = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.deepEqual(dash(res.body), { confirmed: '0', pending: '0', checkins: '0', available: '4', revenue: 'R$ 0,00', refunded: '0' });
});

test('F06-A3 (R12): ingressos de outros eventos não entram no painel', async () => {
  const e1 = await newEvent(t, { capacity: 3 });
  const e2 = await newEvent(t, { capacity: 3, price: '999,00' });
  await newTicket(t, e2.id, { status: 'confirmed' });
  const d = await dashboard(t.ctx, e1.id);
  assert.deepEqual(d, { confirmed: 0, pending: 0, checkins: 0, available: 3, revenueCents: 0, refunded: 0 });
});

test('F06-A3 (R05): evento cancelado mostra vagas disponíveis 0 no painel', async () => {
  const event = await newEvent(t, { capacity: 3 });
  await newTicket(t, event.id, { status: 'confirmed' });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event.id]);
  const res = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.equal(dash(res.body).available, '0');
  assert.equal(dash(res.body).confirmed, '1');
});

test('F06-A3 (R12): receita soma valores grandes com separador de milhar', async () => {
  const event = await newEvent(t, { capacity: 3, price: '1234,56' });
  await newTicket(t, event.id, { status: 'confirmed' });
  const res = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.equal(dash(res.body).revenue, 'R$ 1.234,56');
});

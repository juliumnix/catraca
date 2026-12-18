import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { api, buy, CARD, newEvent, P, userId } from './util.js';

let t;
let c;
before(async () => {
  t = await setupTestApp();
  c = api(t);
});
after(async () => {
  await t.close();
});

const KEYS = ['checkedIn', 'code', 'eventId', 'status', 'ticketId'];

test('F05-A5 (F05-C06): ingresso comprado pela API → 200 {ticketId, code, eventId, status, checkedIn:false}', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const bought = c.json(await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id)));
  const res = await c.get(`/api/partner/tickets/${bought.ticketId}`);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  const body = c.json(res);
  assert.deepEqual(Object.keys(body).sort(), KEYS);
  assert.deepEqual(body, { ticketId: bought.ticketId, code: bought.code, eventId: event.id, status: 'pending', checkedIn: false });
});

test('F05-A5 (F05-C06): ingresso da vitrine (channel storefront) também é servido', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const buyerUserId = await userId(t, P);
  const { ticket } = await t.ctx.services.purchases.purchase({ eventId: event.id, channel: 'storefront', buyerUserId, buyerEmail: P, cardNumber: CARD });
  const res = await c.get(`/api/partner/tickets/${ticket.id}`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(c.json(res), { ticketId: ticket.id, code: ticket.code, eventId: event.id, status: 'pending', checkedIn: false });
});

test('F05-A5 (R08): o status acompanha o serviço de compra (pending → confirmed; declined)', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const { purchases } = t.ctx.services;
  const a = c.json(await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id, { buyerEmail: 'a@example.com' })));
  const b = c.json(await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id, { buyerEmail: 'b@example.com' })));
  await purchases.settleTicket(a.ticketId, 'approved');
  await purchases.settleTicket(b.ticketId, 'declined');
  assert.equal(c.json(await c.get(`/api/partner/tickets/${a.ticketId}`)).status, 'confirmed');
  assert.equal(c.json(await c.get(`/api/partner/tickets/${b.ticketId}`)).status, 'declined');
});

test('F05-A5 (R10): checkedIn é lido de tickets.checked_in (false por padrão, true depois do check-in do F06)', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const bought = c.json(await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id)));
  assert.equal(c.json(await c.get(`/api/partner/tickets/${bought.ticketId}`)).checkedIn, false);
  await t.db.query('UPDATE tickets SET checked_in = true WHERE id = $1', [bought.ticketId]);
  assert.equal(c.json(await c.get(`/api/partner/tickets/${bought.ticketId}`)).checkedIn, true);
});

test('F05-A5 (F05-C06): ingresso inexistente ou id malformado → 404 {"error":"ticket_not_found"}', async () => {
  for (const id of ['tkt_naoexiste', 'tkt_zzzzzzzz', 'lixo', '0', 'TKT_ABCDEFGH', 'evt_zzzzzzzz']) {
    const res = await c.get(`/api/partner/tickets/${id}`);
    assert.equal(res.statusCode, 404, id);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.deepEqual(c.json(res), { error: 'ticket_not_found' }, id);
  }
  // injeção em texto não vaza nada nem derruba a rota
  const res = await c.get(`/api/partner/tickets/${encodeURIComponent("tkt_1' OR '1'='1")}`);
  assert.equal(res.statusCode, 404);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { api, buy, CARD, newEvent, P } from './util.js';

const PASSWORD = 'Catraca#2026';
let t;
let c;
before(async () => {
  t = await setupTestApp();
  c = api(t);
});
after(async () => {
  await t.close();
});

const form = (payload) => new URLSearchParams(payload).toString();
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

async function loginSid(email) {
  const res = await t.app.inject({ method: 'POST', url: '/login', headers: FORM, payload: form({ email, password: PASSWORD }) });
  assert.equal(res.statusCode, 302);
  return res.cookies.find((x) => x.name === 'sid').value;
}

test('XC-06 (R07, F05-C05): lotação 1: a 1ª compra pela API ocupa a vaga, a 2ª dá 409 sold_out e a vitrine mostra "Ingressos esgotados"', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const first = await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id));
  assert.equal(first.statusCode, 202);
  const second = await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id, { buyerEmail: 'outra@example.com' }));
  assert.equal(second.statusCode, 409);
  assert.deepEqual(c.json(second), { error: 'sold_out' });

  const page = await t.app.inject({ method: 'GET', url: `/events/${event.id}` });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Ingressos esgotados/);
  assert.ok(!page.body.includes('data-testid="buy-form"'), 'sem formulário de compra');
  const home = await t.app.inject({ method: 'GET', url: '/' });
  assert.match(home.body, new RegExp(`data-event-id="${event.id}" data-available="0"`));
});

test('XC-06 (F05-C10, R05): a compra pela API ocupa vaga lida pelo seats, pela vitrine e pela própria listagem', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const { seats } = t.ctx.services;
  assert.equal(await seats.available(event.id), 3);
  await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id));
  assert.equal(await seats.available(event.id), 2);
  assert.equal(await seats.occupied(event.id), 1);
  assert.equal(c.json(await c.get('/api/partner/events')).find((e) => e.id === event.id).availableSeats, 2);
  const home = await t.app.inject({ method: 'GET', url: '/' });
  assert.match(home.body, new RegExp(`data-event-id="${event.id}" data-available="2"`));
});

test('XC-06 (R07): compra da vitrine ocupa a vaga vista pela API (os dois canais dividem a lotação)', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const sid = await loginSid(P);
  const web = await t.app.inject({ method: 'POST', url: `/events/${event.id}/buy`, headers: FORM, cookies: { sid }, payload: form({ cardNumber: CARD }) });
  assert.equal(web.statusCode, 302);
  assert.equal(c.json(await c.get('/api/partner/events')).find((e) => e.id === event.id).availableSeats, 1);
  assert.equal((await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id))).statusCode, 202);
  const third = await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id, { buyerEmail: 'z@example.com' }));
  assert.equal(third.statusCode, 409);
  const web2 = await t.app.inject({ method: 'POST', url: `/events/${event.id}/buy`, headers: FORM, cookies: { sid }, payload: form({ cardNumber: CARD }) });
  assert.equal(web2.statusCode, 409);
  assert.match(web2.body, /Ingressos esgotados/);
});

test('F05-A5 (XC-06): o ingresso comprado pela API é lido pela consulta e o da vitrine também (qualquer canal)', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const sid = await loginSid(P);
  await t.app.inject({ method: 'POST', url: `/events/${event.id}/buy`, headers: FORM, cookies: { sid }, payload: form({ cardNumber: CARD }) });
  const viaApi = c.json(await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id)));
  const { rows } = await t.db.query("SELECT id, code FROM tickets WHERE event_id = $1 AND channel = 'storefront'", [event.id]);
  assert.equal(rows.length, 1);
  const web = c.json(await c.get(`/api/partner/tickets/${rows[0].id}`));
  assert.deepEqual(web, { ticketId: rows[0].id, code: rows[0].code, eventId: event.id, status: 'pending', checkedIn: false });
  const partner = c.json(await c.get(`/api/partner/tickets/${viaApi.ticketId}`));
  assert.equal(partner.code, viaApi.code);
  assert.equal(partner.eventId, event.id);
});

test('F05-A4 (R02): o evento sai da listagem e da compra quando deixa de estar publicado/cancelado; a consulta do ingresso segue funcionando', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const bought = c.json(await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id)));
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event.id]);
  assert.equal(c.json(await c.get('/api/partner/events')).find((e) => e.id === event.id), undefined);
  assert.equal((await c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id))).statusCode, 404);
  assert.equal((await c.get(`/api/partner/tickets/${bought.ticketId}`)).statusCode, 200);
});

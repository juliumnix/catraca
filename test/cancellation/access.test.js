import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, B, CARD, P, client, eventStatus, newEvent, snapshot } from './util.js';

let t;
let c;
let sidA;
let sidB;
let sidP;
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidA = await c.login(A);
  sidB = await c.login(B);
  sidP = await c.login(P);
});
after(async () => {
  await t.close();
});

async function eventWithTicket() {
  const event = await newEvent(t, { capacity: 3, name: 'Segredo do Organizador A' });
  await t.ctx.services.purchases.purchase({ eventId: event.id, channel: 'storefront', buyerEmail: P, cardNumber: CARD });
  return event;
}

test('F07-A1 (R13, XC-09, F07-C08): outro organizador → 404 sem dados do evento e nada é cancelado', async () => {
  const event = await eventWithTicket();
  const before = await snapshot(t, event.id);
  const res = await c.post(`/organizer/events/${event.id}/cancel`, {}, sidB);
  assert.equal(res.statusCode, 404);
  assert.doesNotMatch(res.body, /Segredo do Organizador A|Teatro Central|cancel-form/);
  assert.equal(await eventStatus(t, event.id), 'published');
  assert.deepEqual(await snapshot(t, event.id), before);
});

test('F07-A1 (R13, F07-C08): participante → 403 e visitante → 302 /login; nada é cancelado', async () => {
  const event = await eventWithTicket();
  const before = await snapshot(t, event.id);
  const url = `/organizer/events/${event.id}/cancel`;
  assert.equal((await c.post(url, {}, sidP)).statusCode, 403);
  const visitor = await c.post(url, {});
  assert.equal(visitor.statusCode, 302);
  assert.equal(visitor.headers.location, '/login');
  assert.equal(await eventStatus(t, event.id), 'published');
  assert.deepEqual(await snapshot(t, event.id), before);
});

test('F07-A1 (R13): evento inexistente e ids hostis → 404 sem erro 500; o dono continua podendo cancelar o próprio', async () => {
  for (const id of ['evt_zzzzzzzz', 'xyz', 'evt_', "evt_' OR 1=1 --", '%2e%2e', 'x'.repeat(500), '%zz']) {
    const res = await c.post(`/organizer/events/${encodeURIComponent(id)}/cancel`, {}, sidA);
    assert.equal(res.statusCode, 404, id);
    assert.doesNotMatch(res.body, /Segredo/);
  }
  const event = await eventWithTicket();
  assert.equal((await c.post(`/organizer/events/${event.id}/cancel`, {}, sidA)).statusCode, 302);
});

test('F07-A1 (R13): a gestão de evento de outro organizador não traz a seção de cancelamento', async () => {
  const event = await eventWithTicket();
  const res = await c.get(`/organizer/events/${event.id}`, sidB);
  assert.equal(res.statusCode, 404);
  assert.doesNotMatch(res.body, /cancel-section|\/cancel/);
});

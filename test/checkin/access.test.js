import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, B, P, client, dbTicket, newEvent, newTicket } from './util.js';

let t;
let c;
let sidA;
let sidB;
let sidP;
let event;
let ticket;
const NAME = 'Festival Secreto do Organizador A';
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidA = await c.login(A);
  sidB = await c.login(B);
  sidP = await c.login(P);
  event = await newEvent(t, { name: NAME, price: '777,00' });
  ticket = await newTicket(t, event.id, { status: 'confirmed' });
});
after(async () => {
  await t.close();
});

test('XC-07 (R04, F06-C08): o dono vê painel e campo de check-in na página de gestão do F02', async () => {
  const res = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.equal(res.statusCode, 200);
  for (const id of ['dash-confirmed', 'dash-pending', 'dash-checkins', 'dash-available', 'dash-revenue', 'dash-refunded', 'checkin-form']) {
    assert.match(res.body, new RegExp(`data-testid="${id}"`), id);
  }
  assert.match(res.body, new RegExp(`action="/organizer/events/${event.id}/checkin"`));
  assert.match(res.body, /name="code"/);
  assert.match(res.body, /data-testid="edit-form"/, 'a página de gestão do F02 continua inteira');
});

test('F06-A5 (R13, XC-07, F06-C07): outro organizador recebe 404 sem dados no check-in e na gestão, e nada é marcado', async () => {
  const post = await c.post(`/organizer/events/${event.id}/checkin`, { code: ticket.code }, sidB);
  assert.equal(post.statusCode, 404);
  const get = await c.get(`/organizer/events/${event.id}`, sidB);
  assert.equal(get.statusCode, 404);
  for (const res of [post, get]) {
    assert.ok(!res.body.includes(NAME));
    assert.ok(!res.body.includes('R$ 777,00'));
    assert.ok(!res.body.includes('dash-'));
    assert.ok(!res.body.includes('checkin-message'));
    assert.ok(!res.body.includes('Entrada liberada'));
  }
  assert.equal((await dbTicket(t, ticket.id)).checked_in, false);
  // inexistente e de outro dono são indistinguíveis
  const missing = await c.post('/organizer/events/evt_zzzzzzzz/checkin', { code: ticket.code }, sidB);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body, post.body);
});

test('F06-A5 (R13, F06-C07): participante → 403 e visitante → 302 /login, sem marcar nada', async () => {
  const url = `/organizer/events/${event.id}/checkin`;
  const part = await c.post(url, { code: ticket.code }, sidP);
  assert.equal(part.statusCode, 403);
  assert.ok(!part.body.includes(NAME));
  const visitor = await c.post(url, { code: ticket.code });
  assert.equal(visitor.statusCode, 302);
  assert.equal(visitor.headers.location, '/login');
  assert.equal((await c.get(`/organizer/events/${event.id}`, sidP)).statusCode, 403);
  const v = await c.get(`/organizer/events/${event.id}`);
  assert.equal(v.statusCode, 302);
  assert.equal(v.headers.location, '/login');
  assert.equal((await dbTicket(t, ticket.id)).checked_in, false);
});

test('F06-A5 (R13): o dono de outro evento não usa código de um evento que não é dele, mesmo conhecendo o id', async () => {
  const eventB = await newEvent(t, { owner: B, name: 'Evento do B' });
  const res = await c.post(`/organizer/events/${eventB.id}/checkin`, { code: ticket.code }, sidB);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Ingresso inválido para este evento/);
  assert.equal((await dbTicket(t, ticket.id)).checked_in, false);
});

test('XC-07: a seção do F06 é registrada em register e não depende da ordem dos módulos (serviços lidos na requisição)', async () => {
  assert.ok(t.ctx.ui.managementSections.length >= 2);
  assert.equal(typeof t.ctx.services.seats.available, 'function');
});

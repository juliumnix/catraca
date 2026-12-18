import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { toIsoWithOffset } from '../../src/modules/partner/routes.js';
import { api, newEvent } from './util.js';

let t;
let c;
before(async () => {
  t = await setupTestApp();
  c = api(t);
});
after(async () => {
  await t.close();
});

const list = async () => {
  const res = await c.get('/api/partner/events');
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  return c.json(res);
};

test('F05-A1 (F05-C01): evento publicado aparece com id, name, startsAt, priceCents e availableSeats; rascunho não (R02, XC-05)', async () => {
  const published = await newEvent(t, { capacity: 2, price: '100,00', name: 'Publicado' });
  const draft = await newEvent(t, { capacity: 7, publish: false, name: 'Rascunho' });
  const body = await list();
  assert.ok(Array.isArray(body));
  const found = body.find((e) => e.id === published.id);
  assert.ok(found, 'evento publicado na listagem');
  assert.equal(found.name, 'Publicado');
  assert.equal(found.priceCents, 10000);
  assert.equal(found.availableSeats, 2);
  assert.match(found.startsAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/);
  assert.equal(new Date(found.startsAt).getTime(), new Date(published.startsAt).getTime(), 'mesmo instante do banco');
  assert.deepEqual(Object.keys(found).sort(), ['availableSeats', 'id', 'name', 'priceCents', 'startsAt']);
  assert.equal(body.find((e) => e.id === draft.id), undefined, 'rascunho fora da listagem');
});

test('F05-A4 (F05-C08, XC-05): availableSeats = lotação − (pendentes + confirmados) (R05); recusada devolve a vaga', async () => {
  const event = await newEvent(t, { capacity: 4 });
  assert.equal((await list()).find((e) => e.id === event.id).availableSeats, 4);
  const { purchases } = t.ctx.services;
  const a = (await purchases.purchase({ eventId: event.id, channel: 'partner', buyerEmail: 'a@example.com', cardNumber: '4000000000000001' })).ticket;
  const b = (await purchases.purchase({ eventId: event.id, channel: 'storefront', buyerEmail: 'b@example.com', cardNumber: '4000000000000001' })).ticket;
  assert.equal((await list()).find((e) => e.id === event.id).availableSeats, 2);
  await purchases.settleTicket(a.id, 'approved');
  await purchases.settleTicket(b.id, 'declined');
  assert.equal((await list()).find((e) => e.id === event.id).availableSeats, 3);
});

test('F05-A4 (R02, R05): evento cancelado sai da listagem; esgotado continua com availableSeats 0', async () => {
  const cancelled = await newEvent(t, { capacity: 3, name: 'Será cancelado' });
  const full = await newEvent(t, { capacity: 1, name: 'Esgotado' });
  await t.ctx.services.purchases.purchase({ eventId: full.id, channel: 'partner', buyerEmail: 'a@example.com', cardNumber: '4000000000000001' });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelled.id]);
  const body = await list();
  assert.equal(body.find((e) => e.id === cancelled.id), undefined);
  assert.equal(body.find((e) => e.id === full.id).availableSeats, 0);
});

test('F05-A4: a listagem sai por início; sem eventos publicados devolve []', async () => {
  const t2 = await setupTestApp();
  try {
    const c2 = api(t2);
    assert.deepEqual(c2.json(await c2.get('/api/partner/events')), []);
    const late = await newEvent(t2, { name: 'Depois' , startsAt: undefined });
    await t2.db.query("UPDATE events SET starts_at = now() + interval '90 days' WHERE id = $1", [late.id]);
    const early = await newEvent(t2, { name: 'Antes' });
    const names = c2.json(await c2.get('/api/partner/events')).map((e) => e.name);
    assert.deepEqual(names, ['Antes', 'Depois']);
  } finally {
    await t2.close();
  }
});

test('F05-A1: toIsoWithOffset escreve o instante no fuso de Brasília com deslocamento -03:00', () => {
  assert.equal(toIsoWithOffset(new Date('2026-12-06T00:00:00Z')), '2026-12-05T21:00:00-03:00');
  assert.equal(toIsoWithOffset('2027-01-01T02:30:15Z'), '2026-12-31T23:30:15-03:00');
});

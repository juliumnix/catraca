import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, B, client, eventIdFrom, userId, validFields } from './util.js';

let t;
let c;
let sidA;
let sidB;
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidA = await c.login(A);
  sidB = await c.login(B);
});
after(async () => {
  await t.close();
});

const status = async (id) => (await t.db.query('SELECT status FROM events WHERE id = $1', [id])).rows[0].status;

test('F02-A5 (R02): rascunho fora de listPublished; publicar põe na lista; publicar de novo é idempotente (F02-C06)', async () => {
  const svc = t.ctx.services.events;
  const id = eventIdFrom(await c.post('/organizer/events', validFields({ name: 'Visível depois' }), sidA));
  assert.equal(await status(id), 'draft');
  assert.ok(!(await svc.listPublished()).some((e) => e.id === id));

  const pub = await c.post(`/organizer/events/${id}/publish`, {}, sidA);
  assert.equal(pub.statusCode, 302);
  assert.equal(pub.headers.location, `/organizer/events/${id}`);
  assert.equal(await status(id), 'published');
  assert.ok((await svc.listPublished()).some((e) => e.id === id));

  const again = await c.post(`/organizer/events/${id}/publish`, {}, sidA);
  assert.equal(again.statusCode, 302);
  assert.equal(await status(id), 'published');
});

test('F02-A5 (R11): publicar um evento cancelado → 409 e continua cancelado; cancelado não está em listPublished (F02-C06)', async () => {
  const id = eventIdFrom(await c.post('/organizer/events', validFields(), sidA));
  await c.post(`/organizer/events/${id}/publish`, {}, sidA);
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [id]);
  assert.ok(!(await t.ctx.services.events.listPublished()).some((e) => e.id === id));
  const res = await c.post(`/organizer/events/${id}/publish`, {}, sidA);
  assert.equal(res.statusCode, 409);
  assert.equal(await status(id), 'cancelled');
});

test('F02-A5: listPublished ordena por início', async () => {
  const mk = async (name, days) => {
    const { futureStart } = await import('./util.js');
    const id = eventIdFrom(await c.post('/organizer/events', validFields({ name, startsAt: futureStart(days) }), sidA));
    await c.post(`/organizer/events/${id}/publish`, {}, sidA);
    return id;
  };
  const late = await mk('tarde', 90);
  const soon = await mk('cedo', 40);
  const ids = (await t.ctx.services.events.listPublished()).map((e) => e.id);
  assert.ok(ids.indexOf(soon) < ids.indexOf(late));
});

test('F02-A7 (R13): outro organizador não publica nem edita o evento (404) e nada muda', async () => {
  const id = eventIdFrom(await c.post('/organizer/events', validFields({ name: 'Segredo do A' }), sidA));
  const pub = await c.post(`/organizer/events/${id}/publish`, {}, sidB);
  assert.equal(pub.statusCode, 404);
  assert.ok(!pub.body.includes('Segredo do A'));
  const edit = await c.post(`/organizer/events/${id}/edit`, validFields({ name: 'Invadido' }), sidB);
  assert.equal(edit.statusCode, 404);
  assert.ok(!edit.body.includes('Segredo do A'));
  const row = (await t.db.query('SELECT name, status FROM events WHERE id = $1', [id])).rows[0];
  assert.deepEqual(row, { name: 'Segredo do A', status: 'draft' });
});

test('serviço: get, getOwned e update respeitam o dono', async () => {
  const svc = t.ctx.services.events;
  const idA = await userId(t, A);
  const idB = await userId(t, B);
  const id = eventIdFrom(await c.post('/organizer/events', validFields(), sidA));
  assert.equal((await svc.get(id)).id, id);
  assert.equal((await svc.get(id)).priceCents, 10000);
  assert.equal(await svc.get('evt_naoexiste'), null);
  assert.equal(await svc.get("evt_x'; DROP TABLE events;--"), null);
  assert.equal((await svc.getOwned(id, idA)).id, id);
  assert.equal(await svc.getOwned(id, idB), null);
  await assert.rejects(svc.update(id, idB, { name: 'x' }), { code: 'not_found' });
});

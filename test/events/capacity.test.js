import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, client, eventIdFrom, validFields } from './util.js';

// R03: as vagas ocupadas vêm de ctx.services.seats (F03). Aqui o serviço é simulado; o ponto de ponta a ponta com
// ingressos reais é o XC-03 (F03-C10).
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
afterEach(() => {
  delete t.ctx.services.seats;
});

const row = async (id) => (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
const newEvent = async (over) => eventIdFrom(await c.post('/organizer/events', validFields({ capacity: '4', ...over }), sidA));

test('F02-A3 (R03): com 2 vagas ocupadas, reduzir a lotação para 1 é rejeitado (422) e 3 é aceito (F02-C04)', async () => {
  const seen = [];
  t.ctx.services.seats = {
    occupied: async (eventId, client) => {
      seen.push([eventId, Boolean(client)]);
      return 2;
    },
  };
  const id = await newEvent();

  const low = await c.post(`/organizer/events/${id}/edit`, validFields({ capacity: '1' }), sidA);
  assert.equal(low.statusCode, 422);
  assert.match(low.body, /data-testid="form-error"/);
  assert.equal((await row(id)).capacity, 4);

  const equal = await c.post(`/organizer/events/${id}/edit`, validFields({ capacity: '2' }), sidA);
  assert.equal(equal.statusCode, 302); // igual às ocupadas é permitido

  const up = await c.post(`/organizer/events/${id}/edit`, validFields({ capacity: '3' }), sidA);
  assert.equal(up.statusCode, 302);
  assert.equal((await row(id)).capacity, 3);

  assert.ok(seen.length >= 3);
  assert.ok(seen.every(([eventId, hasClient]) => eventId === id && hasClient), 'a contagem roda dentro da transação que trava o evento');
});

test('F02-A3 (R03): sem o serviço seats (antes do F03) nada está ocupado e reduzir é aceito', async () => {
  assert.equal(t.ctx.services.seats, undefined);
  const id = await newEvent({ capacity: '4' });
  assert.equal((await c.post(`/organizer/events/${id}/edit`, validFields({ capacity: '1' }), sidA)).statusCode, 302);
  assert.equal((await row(id)).capacity, 1);
});

test('F02-A3 (R03): a rejeição de lotação via serviço lança capacity_below_occupied', async () => {
  t.ctx.services.seats = { occupied: async () => 5 };
  const id = await newEvent({ capacity: '6' });
  const userA = (await t.db.query('SELECT organizer_id FROM events WHERE id = $1', [id])).rows[0].organizer_id;
  await assert.rejects(t.ctx.services.events.update(id, userA, { capacity: '4' }), { code: 'capacity_below_occupied' });
  const ok = await t.ctx.services.events.update(id, userA, { capacity: '5' });
  assert.equal(ok.capacity, 5);
});

test('F02-A4 (R03): mudar o preço de 100,00 para 150,00 só altera o preço (F02-C05)', async () => {
  const id = await newEvent({ capacity: '2', price: '100,00' });
  await c.post(`/organizer/events/${id}/publish`, {}, sidA);
  const before = await row(id);
  assert.equal(before.price_cents, 10000);

  const res = await c.post(`/organizer/events/${id}/edit`, { price: '150,00' }, sidA);
  assert.equal(res.statusCode, 302);
  const after = await row(id);
  assert.equal(after.price_cents, 15000);
  const { price_cents: _p1, updated_at: _u1, ...restBefore } = before;
  const { price_cents: _p2, updated_at: _u2, ...restAfter } = after;
  assert.deepEqual(restAfter, restBefore);
  assert.equal(after.status, 'published');
});

test('F02-A4 (R03): o formulário completo também só muda o preço quando só ele muda', async () => {
  const id = await newEvent({ capacity: '2', price: '100,00' });
  const page = await c.get(`/organizer/events/${id}`, sidA);
  // o formulário vem preenchido com os valores atuais (inclusive o preço em reais com vírgula)
  assert.match(page.body, /name="price"[^>]*value="100,00"/);
  const before = await row(id);
  const res = await c.post(
    `/organizer/events/${id}/edit`,
    { name: before.name, startsAt: /name="startsAt"[^>]*value="([^"]+)"/.exec(page.body)[1], location: before.location, capacity: '2', price: '150,00' },
    sidA,
  );
  assert.equal(res.statusCode, 302);
  const after = await row(id);
  assert.equal(after.price_cents, 15000);
  assert.equal(after.starts_at.getTime(), before.starts_at.getTime());
  assert.equal(after.name, before.name);
  assert.equal(after.capacity, 2);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, client, eventIdFrom, futureStart, pastStart, validFields } from './util.js';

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

const count = async () => (await t.db.query('SELECT count(*)::int AS n FROM events')).rows[0].n;

test('F02-A1 (R01, R02): evento válido nasce rascunho, em centavos, e redireciona para a gestão (F02-C01)', async () => {
  const res = await c.post('/organizer/events', validFields({ capacity: '2', price: '100,00' }), sidA);
  assert.equal(res.statusCode, 302);
  const id = eventIdFrom(res);
  assert.ok(id, res.headers.location);
  const row = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  assert.equal(row.status, 'draft');
  assert.equal(row.capacity, 2);
  assert.equal(row.price_cents, 10000);
  assert.equal(row.name, 'Show de Verão');
  assert.equal(row.location, 'Teatro Central');
  assert.equal((await c.get(res.headers.location, sidA)).statusCode, 200);
});

test('F02-A1 (R01): preço com ponto, com vírgula e sem centavos', async () => {
  for (const [price, cents] of [['10,5', 1050], ['10.50', 1050], ['10', 1000]]) {
    const res = await c.post('/organizer/events', validFields({ price }), sidA);
    assert.equal(res.statusCode, 302, price);
    const row = (await t.db.query('SELECT price_cents FROM events WHERE id = $1', [eventIdFrom(res)])).rows[0];
    assert.equal(row.price_cents, cents);
  }
});

test('F02-A1 (R01): lotação, preço e nome inválidos → 422 com form-error e nada é inserido (F02-C02)', async () => {
  const before = await count();
  const bad = [
    { capacity: '0' },
    { capacity: '-3' },
    { capacity: 'abc' },
    { capacity: '' },
    { capacity: '1.5' },
    { price: '0' },
    { price: '-1' },
    { price: 'abc' },
    { price: '' },
    { name: '' },
    { name: '   ' },
    { location: '' },
    { startsAt: '' },
    { startsAt: 'amanhã' },
  ];
  for (const over of bad) {
    const res = await c.post('/organizer/events', validFields(over), sidA);
    assert.equal(res.statusCode, 422, JSON.stringify(over));
    assert.match(res.body, /data-testid="form-error"/, JSON.stringify(over));
  }
  assert.equal(await count(), before);
});

test('F02-A1: campos ausentes (corpo vazio) → 422', async () => {
  const before = await count();
  const res = await c.post('/organizer/events', {}, sidA);
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /data-testid="form-error"/);
  assert.equal(await count(), before);
});

test('F02-A1: o 422 reexibe o que foi digitado e escapa HTML', async () => {
  const res = await c.post('/organizer/events', validFields({ name: '<script>x</script>', capacity: '0' }), sidA);
  assert.equal(res.statusCode, 422);
  assert.ok(!res.body.includes('<script>x</script>'));
  assert.match(res.body, /&lt;script&gt;x&lt;\/script&gt;/);
});

test('F02-A2 (R01): início no passado é rejeitado na criação (F02-C03)', async () => {
  const before = await count();
  const res = await c.post('/organizer/events', validFields({ startsAt: pastStart(1) }), sidA);
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /data-testid="form-error"/);
  assert.equal(await count(), before);
});

test('F02-A2 (R01): início no passado é rejeitado na edição e o evento não muda (F02-C03)', async () => {
  const created = await c.post('/organizer/events', validFields(), sidA);
  const id = eventIdFrom(created);
  const before = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  const res = await c.post(`/organizer/events/${id}/edit`, validFields({ startsAt: pastStart(1) }), sidA);
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /data-testid="form-error"/);
  const after = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  assert.deepEqual(after, before);
});

test('F02-A1 (R01): edição válida muda os campos enviados e só eles; edição parcial mantém o resto', async () => {
  const id = eventIdFrom(await c.post('/organizer/events', validFields(), sidA));
  const newStart = futureStart(60);
  const res = await c.post(
    `/organizer/events/${id}/edit`,
    { name: 'Novo nome', startsAt: newStart, location: 'Outro lugar', capacity: '5', price: '20' },
    sidA,
  );
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, `/organizer/events/${id}`);
  let row = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  assert.equal(row.name, 'Novo nome');
  assert.equal(row.location, 'Outro lugar');
  assert.equal(row.capacity, 5);
  assert.equal(row.price_cents, 2000);
  assert.equal(row.status, 'draft');

  assert.equal((await c.post(`/organizer/events/${id}/edit`, { location: 'Só o local' }, sidA)).statusCode, 302);
  row = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  assert.equal(row.location, 'Só o local');
  assert.equal(row.name, 'Novo nome');
  assert.equal(row.price_cents, 2000);
});

test('F02-A1 (R01, R11): evento cancelado não edita → 409 e não muda (F02-C10)', async () => {
  const id = eventIdFrom(await c.post('/organizer/events', validFields(), sidA));
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [id]);
  const before = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  const res = await c.post(`/organizer/events/${id}/edit`, validFields({ name: 'Mudou', price: '999' }), sidA);
  assert.equal(res.statusCode, 409);
  assert.match(res.body, /Evento cancelado não pode ser editado/);
  assert.deepEqual((await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0], before);
});

test('F02-A1: edição inválida → 422 com form-error e dados antigos preservados', async () => {
  const id = eventIdFrom(await c.post('/organizer/events', validFields(), sidA));
  const before = (await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  for (const over of [{ capacity: '0' }, { price: '0' }, { price: 'abc' }, { name: '' }, { capacity: 'x' }]) {
    const res = await c.post(`/organizer/events/${id}/edit`, validFields(over), sidA);
    assert.equal(res.statusCode, 422, JSON.stringify(over));
    assert.match(res.body, /data-testid="form-error"/);
  }
  assert.deepEqual((await t.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0], before);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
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

const ROUNDS = 5;
const BURST = 30;
const CAPACITY = 5;

const count = async (eventId, statuses) =>
  (await t.db.query('SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status = ANY($2)', [eventId, statuses])).rows[0].n;

// R07 / F05-A6 / F05-C07: a compra da API passa pelo MESMO purchases.purchase da vitrine, com a trava FOR UPDATE da linha do evento.
test('F05-A6 (R07, F05-C07): 30 compras simultâneas pela API em lotação 5 = exatamente 5 × 202 e 25 × 409, em 5 eventos novos', async () => {
  for (let round = 1; round <= ROUNDS; round++) {
    const event = await newEvent(t, { capacity: CAPACITY, name: `Rajada ${round}` });
    const responses = await Promise.all(
      Array.from({ length: BURST }, (_, i) => c.post(`/api/partner/events/${event.id}/purchases`, { buyerEmail: `c${i}@example.com`, cardNumber: '4000000000000001' })),
    );
    const byStatus = {};
    for (const r of responses) byStatus[r.statusCode] = (byStatus[r.statusCode] ?? 0) + 1;
    assert.deepEqual(byStatus, { 202: CAPACITY, 409: BURST - CAPACITY }, `rodada ${round}: ${JSON.stringify(byStatus)}`);

    const accepted = responses.filter((r) => r.statusCode === 202).map((r) => c.json(r));
    assert.ok(accepted.every((b) => b.status === 'pending' && /^tkt_/.test(b.ticketId)));
    assert.equal(new Set(accepted.map((b) => b.code)).size, CAPACITY, `rodada ${round}: códigos únicos`);
    assert.ok(responses.filter((r) => r.statusCode === 409).every((r) => r.body === '{"error":"sold_out"}'));

    assert.equal(await count(event.id, ['pending', 'confirmed']), CAPACITY, `rodada ${round}: ocupadas no banco`);
    assert.equal(await count(event.id, ['pending', 'confirmed', 'declined', 'cancelled', 'refunded']), CAPACITY, `rodada ${round}: nenhum ingresso a mais`);
    assert.equal(await t.ctx.services.seats.available(event.id), 0);
    assert.equal(c.json(await c.get('/api/partner/events')).find((e) => e.id === event.id).availableSeats, 0);
  }
});

test('F05-A6 (R07): vitrine e API competindo pelas mesmas 5 vagas: o total vendido é 5, nunca mais', async () => {
  const event = await newEvent(t, { capacity: CAPACITY, name: 'Dois canais' });
  const { purchases } = t.ctx.services;
  const fromApi = Array.from({ length: BURST / 2 }, (_, i) =>
    c.post(`/api/partner/events/${event.id}/purchases`, { buyerEmail: `api${i}@example.com`, cardNumber: '4000000000000001' }).then((r) => r.statusCode),
  );
  const fromStore = Array.from({ length: BURST / 2 }, (_, i) =>
    purchases
      .purchase({ eventId: event.id, channel: 'storefront', buyerEmail: `web${i}@example.com`, cardNumber: '4000000000000001' })
      .then(() => 202, (err) => (err.code === 'sold_out' ? 409 : 500)),
  );
  const all = await Promise.all([...fromApi, ...fromStore]);
  assert.equal(all.filter((s) => s === 202).length, CAPACITY);
  assert.equal(all.filter((s) => s === 409).length, BURST - CAPACITY);
  assert.equal(await count(event.id, ['pending', 'confirmed']), CAPACITY);
});

test('F05-A3 (R07): rajada em evento esgotado devolve só 409, sem erros 5xx', async () => {
  const event = await newEvent(t, { capacity: 1 });
  assert.equal((await c.post(`/api/partner/events/${event.id}/purchases`, { buyerEmail: 'a@example.com', cardNumber: '4000000000000001' })).statusCode, 202);
  const responses = await Promise.all(
    Array.from({ length: BURST }, (_, i) => c.post(`/api/partner/events/${event.id}/purchases`, { buyerEmail: `d${i}@example.com`, cardNumber: '4000000000000001' })),
  );
  assert.ok(responses.every((r) => r.statusCode === 409));
  assert.equal(await count(event.id, ['pending', 'confirmed']), 1);
});

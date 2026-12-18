import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, CARD, P, api, client, countsByStatus, eventStatus, newEvent, sleep, waitFor } from './util.js';

// XC-11 / F07-C09: corrida compra × cancelamento. Worker do gateway rodando (escala 0.001) para também disputar com a liquidação.
let t;
let c;
let sidA;
let sidP;
before(async () => {
  t = await setupTestApp({ start: true });
  c = client(t);
  sidA = await c.login(A);
  sidP = await c.login(P);
});
after(async () => {
  await t.close();
});

const CARDS = ['4000000000000001', '4000000000000003', '4000000000000002', '4000000000000004'];
const CONCURRENT = 40;

async function oneRound(round) {
  const event = await newEvent(t, { capacity: 100, price: '50,00' });
  const partner = api(t);
  let cancelPromise;
  const fireCancel = () => {
    cancelPromise ??= c.post(`/organizer/events/${event.id}/cancel`, {}, sidA);
  };
  // A rajada se espalha por ~120 ms (a compra i parte em i*3 ms) e o cancelamento dispara num ponto diferente a cada rodada.
  const timer = setTimeout(fireCancel, 15 + round * 12);

  // 40 compras (metade pela vitrine, metade pela API de parceiros) em rajada; o cancelamento dispara no meio.
  const purchases = Array.from({ length: CONCURRENT }, async (_, i) => {
    await sleep(i * 3);
    const cardNumber = CARDS[i % CARDS.length];
    const res =
      i % 2 === 0
        ? await c.post(`/events/${event.id}/buy`, { cardNumber }, sidP)
        : await partner.post(`/api/partner/events/${event.id}/purchases`, { buyerEmail: 'ana@example.com', cardNumber });
    return res;
  });
  const responses = await Promise.all(purchases);
  clearTimeout(timer);
  fireCancel();
  const cancelRes = await cancelPromise;

  assert.equal(cancelRes.statusCode, 302, 'o cancelamento responde 302 mesmo no meio da rajada');
  for (const r of responses) {
    // compra aceita (302 vitrine / 202 API) ou recusada por evento indisponível (404); nunca 500 nem 409 sold_out (lotação 100)
    assert.ok([302, 202, 404].includes(r.statusCode), `status inesperado ${r.statusCode}: ${r.body.slice(0, 200)}`);
  }
  assert.equal(await eventStatus(t, event.id), 'cancelled');

  // Esgota os jobs do gateway (escala 0.001: 30–40 ms) e confere o estado final.
  await waitFor(
    async () => (await t.db.query('SELECT count(*)::int AS n FROM payment_jobs j JOIN tickets k ON k.id = j.ticket_id WHERE k.event_id = $1 AND j.processed_at IS NULL', [event.id])).rows[0].n === 0,
    { timeoutMs: 10_000, what: 'jobs processados' },
  );
  const counts = await countsByStatus(t, event.id);
  assert.equal(counts.pending ?? 0, 0, `rodada ${round}: ${JSON.stringify(counts)}`);
  assert.equal(counts.confirmed ?? 0, 0, `rodada ${round}: ${JSON.stringify(counts)}`);
  const accepted = responses.filter((r) => r.statusCode !== 404).length;
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), accepted, 'cada compra aceita virou exatamente um ingresso');
  assert.equal(await t.ctx.services.seats.available(event.id), 0);
  return { counts, accepted, refused: CONCURRENT - accepted };
}

for (let round = 0; round < 8; round++) {
  test(`XC-11 (R07, R11, F07-C09): ${CONCURRENT} compras simultâneas com o cancelamento no meio (rodada ${round + 1}) → nenhum pending/confirmed no evento cancelado`, async (tc) => {
    const out = await oneRound(round);
    tc.diagnostic(`rodada ${round + 1}: ${JSON.stringify(out)}`);
  });
}

test('XC-11 (R11): depois do commit do cancelamento qualquer compra nova é 404 e o ingresso não nasce', async () => {
  const event = await newEvent(t, { capacity: 100 });
  assert.equal((await c.post(`/organizer/events/${event.id}/cancel`, {}, sidA)).statusCode, 302);
  const results = await Promise.all(
    Array.from({ length: CONCURRENT }, () => c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP)),
  );
  assert.ok(results.every((r) => r.statusCode === 404));
  assert.deepEqual(await countsByStatus(t, event.id), {});
});

test('F07-A1 (R11): 10 cancelamentos simultâneos do mesmo evento → exatamente um 302, os demais 409; cada ingresso muda uma vez', async () => {
  const event = await newEvent(t, { capacity: 20 });
  const { purchases } = t.ctx.services;
  for (let i = 0; i < 6; i++) {
    const { ticket } = await purchases.purchase({ eventId: event.id, channel: 'storefront', buyerEmail: P, cardNumber: '4000000000000003' });
    if (i % 2) await purchases.settleTicket(ticket.id, 'approved');
  }
  const res = await Promise.all(Array.from({ length: 10 }, () => c.post(`/organizer/events/${event.id}/cancel`, {}, sidA)));
  assert.equal(res.filter((r) => r.statusCode === 302).length, 1);
  assert.equal(res.filter((r) => r.statusCode === 409).length, 9);
  assert.deepEqual(await countsByStatus(t, event.id), { cancelled: 3, refunded: 3 });
});

test('XC-11 (R08, R11): settleTicket (approved) de todos os pendentes disparado junto com o cancelamento, 10 rodadas → nunca sobra pending/confirmed', async () => {
  const { purchases } = t.ctx.services;
  const { cancelEvent } = t.ctx.services.cancellation;
  for (let round = 0; round < 10; round++) {
    const event = await newEvent(t, { capacity: 60 });
    const ids = [];
    for (let i = 0; i < 40; i++) ids.push((await purchases.purchase({ eventId: event.id, channel: 'partner', buyerEmail: P, cardNumber: '4000000000000003' })).ticket.id);
    await Promise.all([
      ...ids.map((id, i) => sleep(i % 4).then(() => purchases.settleTicket(id, i % 5 === 0 ? 'declined' : 'approved'))),
      sleep(2).then(() => cancelEvent(event.id, event.organizerId)),
    ]);
    const counts = await countsByStatus(t, event.id);
    assert.equal(counts.pending ?? 0, 0, `rodada ${round}: ${JSON.stringify(counts)}`);
    assert.equal(counts.confirmed ?? 0, 0, `rodada ${round}: ${JSON.stringify(counts)}`);
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 40);
  }
});

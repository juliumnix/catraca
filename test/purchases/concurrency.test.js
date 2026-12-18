import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buyArgs, client, countOccupying, countTickets, newEvent, P } from './util.js';

let t;
let c;
let sidP;
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidP = await c.login(P);
});
after(async () => {
  await t.close();
});

const ROUNDS = 10;
const BURST = 30;
const CAPACITY = 5;

// R07: com a trava FOR UPDATE da linha do evento, 30 compras simultâneas em lotação 5 dão exatamente 5 sucessos e 25 sold_out.
test('F03-A4 (R07, F03-C04): 30 compras simultâneas pelo serviço em lotação 5, em 10 eventos novos', async () => {
  const { purchases } = t.ctx.services;
  for (let round = 1; round <= ROUNDS; round++) {
    const event = await newEvent(t, { capacity: CAPACITY, name: `Serviço ${round}` });
    const results = await Promise.all(
      Array.from({ length: BURST }, () =>
        purchases.purchase(buyArgs(event.id)).then(
          (r) => ({ ok: true, ticket: r.ticket }),
          (err) => ({ ok: false, code: err.code }),
        ),
      ),
    );
    const ok = results.filter((r) => r.ok);
    const soldOut = results.filter((r) => !r.ok && r.code === 'sold_out');
    assert.equal(ok.length, CAPACITY, `rodada ${round}: sucessos`);
    assert.equal(soldOut.length, BURST - CAPACITY, `rodada ${round}: sold_out`);
    assert.equal(results.length, ok.length + soldOut.length, `rodada ${round}: nenhum outro erro`);
    assert.equal(await countOccupying(t, event.id), CAPACITY, `rodada ${round}: ocupadas no banco`);
    assert.equal(await countTickets(t, event.id), CAPACITY, `rodada ${round}: nenhum ingresso a mais`);
    assert.equal(new Set(ok.map((r) => r.ticket.code)).size, CAPACITY, `rodada ${round}: códigos únicos`);
    assert.equal(await t.ctx.services.seats.available(event.id), 0);
  }
});

test('F03-A4 (R07, F03-C04): 30 compras simultâneas por HTTP em lotação 5, em 10 eventos novos', async () => {
  for (let round = 1; round <= ROUNDS; round++) {
    const event = await newEvent(t, { capacity: CAPACITY, name: `HTTP ${round}` });
    const responses = await Promise.all(
      Array.from({ length: BURST }, () => c.post(`/events/${event.id}/buy`, { cardNumber: '4000000000000001' }, sidP)),
    );
    const byStatus = {};
    for (const r of responses) byStatus[r.statusCode] = (byStatus[r.statusCode] ?? 0) + 1;
    assert.deepEqual(byStatus, { 302: CAPACITY, 409: BURST - CAPACITY }, `rodada ${round}: ${JSON.stringify(byStatus)}`);
    for (const r of responses) {
      if (r.statusCode === 302) assert.equal(r.headers.location, '/my/tickets');
      else assert.match(r.body, /Ingressos esgotados/);
    }
    assert.equal(await countOccupying(t, event.id), CAPACITY, `rodada ${round}: ocupadas no banco`);
  }
});

test('F03-A4 (R07): lotação 1 com 30 compras simultâneas vende exatamente 1', async () => {
  const { purchases } = t.ctx.services;
  const event = await newEvent(t, { capacity: 1 });
  const results = await Promise.allSettled(Array.from({ length: BURST }, () => purchases.purchase(buyArgs(event.id))));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'sold_out'));
  assert.equal(await countOccupying(t, event.id), 1);
});

test('F03-A4 (R07, R08): compras e recusas simultâneas nunca passam da lotação', async () => {
  const { purchases } = t.ctx.services;
  const event = await newEvent(t, { capacity: 3 });
  const first = await Promise.all([1, 2, 3].map(() => purchases.purchase(buyArgs(event.id))));
  // recusa os 3 enquanto 20 novas compras competem pelas vagas liberadas
  const mixed = await Promise.allSettled([
    ...first.map((r) => purchases.settleTicket(r.ticket.id, 'declined')),
    ...Array.from({ length: 20 }, () => purchases.purchase(buyArgs(event.id))),
  ]);
  assert.ok(mixed.every((r) => r.status === 'fulfilled' || r.reason.code === 'sold_out'));
  assert.ok((await countOccupying(t, event.id)) <= 3);
  // depois que tudo assentou, as vagas liberadas voltam a ser vendidas até o limite, nunca além
  await Promise.allSettled(Array.from({ length: 10 }, () => purchases.purchase(buyArgs(event.id))));
  assert.equal(await countOccupying(t, event.id), 3);
});

test('F03-A4 (R07): compras de eventos diferentes não se bloqueiam nem se misturam', async () => {
  const { purchases } = t.ctx.services;
  const events = await Promise.all([newEvent(t, { capacity: 2 }), newEvent(t, { capacity: 3 }), newEvent(t, { capacity: 4 })]);
  await Promise.allSettled(events.flatMap((e) => Array.from({ length: 12 }, () => purchases.purchase(buyArgs(e.id)))));
  assert.deepEqual(await Promise.all(events.map((e) => countOccupying(t, e.id))), [2, 3, 4]);
});

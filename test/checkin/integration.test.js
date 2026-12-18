import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, CARD, P, client, dash, dbTicket, newEvent, testid } from './util.js';

let t;
let c;
let sidA;
let sidP;
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidA = await c.login(A);
  sidP = await c.login(P);
});
after(async () => {
  await t.close();
});

// F06-C06 / XC-08 (R12): um ingresso pela vitrine (web) e outro pelo canal de parceiros entram nos números e fazem check-in.
test('XC-08 (F06-A3, F06-A4, R12, F06-C06): vitrine e API entram em Confirmados, Receita e Vagas, e ambos fazem check-in', async () => {
  const event = await newEvent(t, { capacity: 3, price: '100,00' });
  const url = `/organizer/events/${event.id}`;
  assert.deepEqual(dash((await c.get(url, sidA)).body), {
    confirmed: '0', pending: '0', checkins: '0', available: '3', revenue: 'R$ 0,00', refunded: '0',
  });

  // vitrine: compra pela web como participante
  const buy = await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP);
  assert.equal(buy.statusCode, 302);
  // parceiro: canal 'partner' pelo serviço (a F05 usa este mesmo serviço)
  const { ticket: partner } = await t.ctx.services.purchases.purchase({ eventId: event.id, channel: 'partner', buyerEmail: 'p@x.com', cardNumber: CARD });
  const { rows } = await t.db.query("SELECT id, code, channel FROM tickets WHERE event_id = $1 ORDER BY channel", [event.id]);
  assert.deepEqual(rows.map((r) => r.channel), ['partner', 'storefront']);
  assert.equal(rows.find((r) => r.channel === 'partner').id, partner.id);

  assert.deepEqual(dash((await c.get(url, sidA)).body), {
    confirmed: '0', pending: '2', checkins: '0', available: '1', revenue: 'R$ 0,00', refunded: '0',
  });
  for (const r of rows) await t.ctx.services.purchases.settleTicket(r.id, 'approved');
  assert.deepEqual(dash((await c.get(url, sidA)).body), {
    confirmed: '2', pending: '0', checkins: '0', available: '1', revenue: 'R$ 200,00', refunded: '0',
  });

  for (const r of rows) {
    const res = await c.post(`${url}/checkin`, { code: r.code }, sidA);
    assert.equal(testid(res.body, 'checkin-message'), 'Entrada liberada', r.channel);
  }
  assert.deepEqual(dash((await c.get(url, sidA)).body), {
    confirmed: '2', pending: '0', checkins: '2', available: '1', revenue: 'R$ 200,00', refunded: '0',
  });
  for (const r of rows) assert.equal((await dbTicket(t, r.id)).checked_in, true);
});

test('F06-A3 (R03, R12): preço alterado no meio mantém a receita pelo preço de cada compra', async () => {
  const event = await newEvent(t, { capacity: 5, price: '100,00' });
  const { purchases, events } = t.ctx.services;
  const buy = () => purchases.purchase({ eventId: event.id, channel: 'storefront', buyerEmail: P, cardNumber: CARD });
  const a = await buy();
  await events.update(event.id, event.organizerId, { price: '150,00' });
  const b = await buy();
  await purchases.settleTicket(a.ticket.id, 'approved');
  await purchases.settleTicket(b.ticket.id, 'approved');
  const res = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.equal(dash(res.body).revenue, 'R$ 250,00');
  assert.match(res.body, /R\$ 150,00/); // preço atual do evento aparece na gestão, mas não na receita
});

import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buyArgs, countTickets, newEvent, userId, P } from './util.js';

let t;
let purchases;
before(async () => {
  t = await setupTestApp();
  purchases = t.ctx.services.purchases;
});
after(async () => {
  await t.close();
});

const total = async () => (await t.db.query('SELECT count(*)::int AS n FROM tickets')).rows[0].n;

test('F03-A2 (R06, R09): a compra nasce pending, com código de 8 caracteres, preço do evento e dono', async () => {
  const event = await newEvent(t, { capacity: 3, price: '350,00' });
  const buyerUserId = await userId(t, P);
  const { ticket } = await purchases.purchase(buyArgs(event.id, { buyerUserId }));
  assert.equal(ticket.status, 'pending');
  assert.match(ticket.id, /^tkt_[0-9a-z]{8}$/);
  assert.match(ticket.code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(ticket.priceCents, 35000);
  assert.equal(ticket.price_cents, 35000);
  assert.equal(ticket.eventId, event.id);
  assert.equal(ticket.channel, 'storefront');
  assert.equal(ticket.checkedIn, false);
  const row = (await t.db.query('SELECT * FROM tickets WHERE id = $1', [ticket.id])).rows[0];
  assert.equal(row.status, 'pending');
  assert.equal(row.code, ticket.code);
  assert.equal(row.buyer_user_id, buyerUserId);
  assert.equal(row.buyer_email, 'participante@catraca.test');
  assert.deepEqual(await t.ctx.services.purchases.getTicket(ticket.id), ticket);
  assert.equal(await t.ctx.services.purchases.getTicket('tkt_naoexiste'), null);
});

test('F03-A2 (R06): compra de parceiro (canal partner, sem usuário) também nasce pendente e ocupa vaga', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const { ticket } = await purchases.purchase(buyArgs(event.id, { channel: 'partner', buyerEmail: 'Parceiro@Loja.TEST ' }));
  assert.equal(ticket.channel, 'partner');
  assert.equal(ticket.buyerUserId, null);
  assert.equal(ticket.buyerEmail, 'parceiro@loja.test');
  await assert.rejects(purchases.purchase(buyArgs(event.id, { channel: 'partner' })), { code: 'sold_out' });
});

test('F03-A8 (F03-C08): cartão fora de 16 dígitos é rejeitado antes de criar ingresso e de consumir vaga', async () => {
  const event = await newEvent(t, { capacity: 1 });
  for (const cardNumber of ['123', '40000000000000012', '', '400000000000000', '4000 0000 0000 0001', '400000000000000a', undefined, null, 4000000000000001]) {
    await assert.rejects(purchases.purchase(buyArgs(event.id, { cardNumber })), { name: 'PurchaseError', code: 'invalid_request' }, String(cardNumber));
  }
  assert.equal(await countTickets(t, event.id), 0);
  assert.equal(await t.ctx.services.seats.available(event.id), 1);
  assert.equal((await purchases.purchase(buyArgs(event.id))).ticket.status, 'pending'); // a vaga continua livre
});

test('F03-A8: e-mail inválido e canal inválido são invalid_request e não criam ingresso', async () => {
  const event = await newEvent(t, { capacity: 2 });
  for (const buyerEmail of ['', 'semarroba', 'a@b', 'a b@c.d', undefined, 42]) {
    await assert.rejects(purchases.purchase(buyArgs(event.id, { buyerEmail })), { code: 'invalid_request' }, String(buyerEmail));
  }
  await assert.rejects(purchases.purchase(buyArgs(event.id, { channel: 'balcao' })), { code: 'invalid_request' });
  await assert.rejects(purchases.purchase(buyArgs(event.id, { buyerUserId: 'nao-e-uuid' })), { code: 'invalid_request' });
  await assert.rejects(purchases.purchase(), { code: 'invalid_request' });
  assert.equal(await countTickets(t, event.id), 0);
});

test('F03-A7 (R02, F03-C07): rascunho, inexistente e cancelado respondem event_not_available e não criam ingresso', async () => {
  const before = await total();
  const draft = await newEvent(t, { publish: false });
  await assert.rejects(purchases.purchase(buyArgs(draft.id)), { code: 'event_not_available' });
  await assert.rejects(purchases.purchase(buyArgs('evt_00000000')), { code: 'event_not_available' });
  await assert.rejects(purchases.purchase(buyArgs('lixo')), { code: 'event_not_available' });
  await assert.rejects(purchases.purchase(buyArgs(undefined)), { code: 'event_not_available' });

  const cancelled = await newEvent(t, { capacity: 2 });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelled.id]);
  await assert.rejects(purchases.purchase(buyArgs(cancelled.id)), { code: 'event_not_available' });
  assert.equal(await total(), before);

  const published = await newEvent(t);
  assert.equal((await purchases.purchase(buyArgs(published.id))).ticket.status, 'pending');
});

test('F03-A2 (contrato da API): a ordem dos erros é invalid_request, event_not_available, sold_out', async () => {
  const draft = await newEvent(t, { publish: false });
  await assert.rejects(purchases.purchase(buyArgs(draft.id, { cardNumber: '12' })), { code: 'invalid_request' });
  await assert.rejects(purchases.purchase(buyArgs('evt_00000000', { cardNumber: '12' })), { code: 'invalid_request' });
  const full = await newEvent(t, { capacity: 1 });
  await purchases.purchase(buyArgs(full.id));
  await assert.rejects(purchases.purchase(buyArgs(full.id)), { code: 'sold_out' });
  await assert.rejects(purchases.purchase(buyArgs(full.id, { cardNumber: '12' })), { code: 'invalid_request' });
});

test('F03-A3 (R07, F03-C03): sem vaga a compra seguinte é sold_out e nada é criado', async () => {
  const event = await newEvent(t, { capacity: 2 });
  await purchases.purchase(buyArgs(event.id));
  await purchases.purchase(buyArgs(event.id));
  await assert.rejects(purchases.purchase(buyArgs(event.id)), { code: 'sold_out' });
  assert.equal(await countTickets(t, event.id), 2);
});

test('F03-C10 (R03): o ingresso copia o preço da compra; mudar o preço depois não o altera', async () => {
  const event = await newEvent(t, { capacity: 3, price: '100,00' });
  const a = (await purchases.purchase(buyArgs(event.id))).ticket;
  const b = (await purchases.purchase(buyArgs(event.id))).ticket;
  await t.ctx.services.events.update(event.id, event.organizerId, { price: '150,00' });
  const c = (await purchases.purchase(buyArgs(event.id))).ticket;
  const prices = async (...ids) => (await t.db.query('SELECT id, price_cents FROM tickets WHERE id = ANY($1) ORDER BY id', [ids])).rows;
  const byId = Object.fromEntries((await prices(a.id, b.id, c.id)).map((r) => [r.id, r.price_cents]));
  assert.equal(byId[a.id], 10000);
  assert.equal(byId[b.id], 10000);
  assert.equal(byId[c.id], 15000);
});

test('F03-A5 (R08): a vaga de um ingresso recusado volta para a venda', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const { ticket } = await purchases.purchase(buyArgs(event.id));
  await assert.rejects(purchases.purchase(buyArgs(event.id)), { code: 'sold_out' });
  assert.equal(await purchases.settleTicket(ticket.id, 'declined'), true);
  assert.equal((await purchases.purchase(buyArgs(event.id))).ticket.status, 'pending');
});

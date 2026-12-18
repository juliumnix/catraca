import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { api, buy, CARD, newEvent } from './util.js';

let t;
let c;
before(async () => {
  t = await setupTestApp();
  c = api(t);
});
after(async () => {
  await t.close();
});

const url = (eventId) => `/api/partner/events/${eventId}/purchases`;
const countTickets = async (eventId) => (await t.db.query('SELECT count(*)::int AS n FROM tickets WHERE event_id = $1', [eventId])).rows[0].n;

test('F05-A6 (R06, F05-C03): compra válida responde 202 {ticketId, code, status:"pending"} e ocupa vaga', async () => {
  const event = await newEvent(t, { capacity: 2, price: '100,00' });
  const res = await c.post(url(event.id), buy(event.id));
  assert.equal(res.statusCode, 202);
  assert.match(res.headers['content-type'], /application\/json/);
  const body = c.json(res);
  assert.deepEqual(Object.keys(body).sort(), ['code', 'status', 'ticketId']);
  assert.match(body.ticketId, /^tkt_[0-9a-z]{8}$/);
  assert.match(body.code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(body.status, 'pending');
  assert.equal(await t.ctx.services.seats.available(event.id), 1);
  const listed = c.json(await c.get('/api/partner/events')).find((e) => e.id === event.id);
  assert.equal(listed.availableSeats, 1);

  // mesmo serviço da vitrine, canal 'partner', preço vigente (R03), comprador sem conta
  const { rows } = await t.db.query('SELECT * FROM tickets WHERE id = $1', [body.ticketId]);
  assert.equal(rows[0].channel, 'partner');
  assert.equal(rows[0].status, 'pending');
  assert.equal(rows[0].price_cents, 10000);
  assert.equal(rows[0].buyer_email, 'ana@example.com');
  assert.equal(rows[0].buyer_user_id, null);
  assert.equal(rows[0].code, body.code);
});

test('F05-A6 (R09): cada compra recebe um código diferente', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const bodies = [];
  for (let i = 0; i < 3; i++) bodies.push(c.json(await c.post(url(event.id), buy(event.id, { buyerEmail: `p${i}@example.com` }))));
  assert.equal(new Set(bodies.map((b) => b.code)).size, 3);
  assert.equal(new Set(bodies.map((b) => b.ticketId)).size, 3);
});

test('F05-A3 (F05-C04): corpo inválido → 422 {"error":"invalid_request"} e nenhum ingresso é criado', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const invalid = [
    ['sem cardNumber', { buyerEmail: 'ana@example.com' }],
    ['sem buyerEmail', { cardNumber: CARD }],
    ['e-mail "x"', { buyerEmail: 'x', cardNumber: CARD }],
    ['e-mail vazio', { buyerEmail: '', cardNumber: CARD }],
    ['e-mail não-string', { buyerEmail: 123, cardNumber: CARD }],
    ['cartão "123"', { buyerEmail: 'ana@example.com', cardNumber: '123' }],
    ['cartão com 15 dígitos', { buyerEmail: 'ana@example.com', cardNumber: '400000000000001' }],
    ['cartão com 17 dígitos', { buyerEmail: 'ana@example.com', cardNumber: '40000000000000011' }],
    ['cartão com 16 caracteres não numéricos', { buyerEmail: 'ana@example.com', cardNumber: '4000-0000-0000-01' }],
    ['cartão numérico (não string)', { buyerEmail: 'ana@example.com', cardNumber: 4000000000000001 }],
    ['objeto vazio', {}],
  ];
  for (const [label, body] of invalid) {
    const res = await c.post(url(event.id), body);
    assert.equal(res.statusCode, 422, label);
    assert.deepEqual(c.json(res), { error: 'invalid_request' }, label);
  }
  assert.equal(await countTickets(event.id), 0, 'nada foi criado');
});

test('F05-A3 (F05-C04): JSON malformado, corpo ausente ou que não é objeto → 422 invalid_request', async () => {
  const event = await newEvent(t, { capacity: 5 });
  const cases = [
    ['JSON malformado', '{"buyerEmail":"a@b.co",'],
    ['JSON vazio com content-type json', ''],
    ['sem corpo nem content-type', undefined],
    ['null', 'null'],
    ['array', '[]'],
    ['string', '"oi"'],
    ['número', '42'],
  ];
  for (const [label, body] of cases) {
    const res = await c.post(url(event.id), body);
    assert.equal(res.statusCode, 422, label);
    assert.deepEqual(c.json(res), { error: 'invalid_request' }, label);
  }
  const text = await c.post(url(event.id), 'buyerEmail=a', { 'content-type': 'text/plain' });
  assert.equal(text.statusCode, 422, 'tipo de conteúdo desconhecido');
  assert.deepEqual(c.json(text), { error: 'invalid_request' });
  assert.equal(await countTickets(event.id), 0);
});

test('F05-A3 (F05-C04): a ordem é 422 → 404 → 409: corpo inválido vence evento inexistente, rascunho, cancelado e esgotado', async () => {
  const draft = await newEvent(t, { capacity: 2, publish: false });
  const cancelled = await newEvent(t, { capacity: 2 });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelled.id]);
  const full = await newEvent(t, { capacity: 1 });
  assert.equal((await c.post(url(full.id), buy(full.id))).statusCode, 202);

  const bad = { buyerEmail: 'x', cardNumber: '123' };
  for (const id of ['evt_naoexiste', 'evt_zzzzzzzz', 'lixo', draft.id, cancelled.id, full.id]) {
    const res = await c.post(url(id), bad);
    assert.equal(res.statusCode, 422, `${id} com corpo inválido`);
    assert.deepEqual(c.json(res), { error: 'invalid_request' });
  }
  // JSON malformado também vence o 404 e o 409
  assert.equal((await c.post(url('evt_naoexiste'), '{')).statusCode, 422);
  assert.equal((await c.post(url(full.id), '{')).statusCode, 422);
});

test('F05-A3 (R02, R11, F05-C04): inexistente, rascunho e cancelado com corpo válido → 404 {"error":"event_not_available"}', async () => {
  const draft = await newEvent(t, { capacity: 2, publish: false });
  const cancelled = await newEvent(t, { capacity: 2 });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelled.id]);
  for (const id of ['evt_naoexiste', 'evt_zzzzzzzz', 'lixo', 'EVT_ABCDEFGH', draft.id, cancelled.id]) {
    const res = await c.post(url(id), buy(id));
    assert.equal(res.statusCode, 404, id);
    assert.deepEqual(c.json(res), { error: 'event_not_available' }, id);
  }
  assert.equal(await countTickets(draft.id), 0);
  assert.equal(await countTickets(cancelled.id), 0);
});

test('F05-A3 (R07, F05-C05): sem vaga → 409 {"error":"sold_out"}; recusa libera a vaga e a compra volta a passar', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const first = await c.post(url(event.id), buy(event.id, { buyerEmail: 'a@example.com' }));
  const second = await c.post(url(event.id), buy(event.id, { buyerEmail: 'b@example.com' }));
  const third = await c.post(url(event.id), buy(event.id, { buyerEmail: 'c@example.com' }));
  assert.deepEqual([first.statusCode, second.statusCode, third.statusCode], [202, 202, 409]);
  assert.deepEqual(c.json(third), { error: 'sold_out' });
  assert.equal(await countTickets(event.id), 2);

  await t.ctx.services.purchases.settleTicket(c.json(first).ticketId, 'declined'); // R08: a vaga volta
  const again = await c.post(url(event.id), buy(event.id, { buyerEmail: 'd@example.com' }));
  assert.equal(again.statusCode, 202);
  assert.equal((await c.post(url(event.id), buy(event.id))).statusCode, 409);
});

test('F05-A6 (R05, R08): ingresso confirmado continua ocupando a vaga na API', async () => {
  const event = await newEvent(t, { capacity: 1 });
  const first = c.json(await c.post(url(event.id), buy(event.id)));
  await t.ctx.services.purchases.settleTicket(first.ticketId, 'approved');
  const res = await c.post(url(event.id), buy(event.id, { buyerEmail: 'outro@example.com' }));
  assert.equal(res.statusCode, 409);
  assert.deepEqual(c.json(res), { error: 'sold_out' });
});

test('cartão nunca é gravado nem devolvido (regra do projeto)', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const card = '4000000000000001';
  const res = await c.post(url(event.id), buy(event.id, { cardNumber: card }));
  assert.equal(res.statusCode, 202);
  assert.ok(!res.body.includes(card));
  const { rows } = await t.db.query('SELECT t::text AS row FROM tickets t WHERE event_id = $1', [event.id]);
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].row.includes(card));
  const bad = await c.post(url(event.id), buy(event.id, { cardNumber: '40000000000000011' }));
  assert.ok(!bad.body.includes('40000000000000011'));
});

test('F05-A6: o assinante de onTicketCreated recebe o ingresso do canal partner (gateway do F04 pega pelo hook)', async () => {
  const got = [];
  t.ctx.hooks.onTicketCreated(({ ticket, cardNumber }) => got.push({ channel: ticket.channel, card: cardNumber }));
  const event = await newEvent(t, { capacity: 1 });
  await c.post(url(event.id), buy(event.id, { cardNumber: '4000000000000002' }));
  assert.deepEqual(got, [{ channel: 'partner', card: '4000000000000002' }]);
});

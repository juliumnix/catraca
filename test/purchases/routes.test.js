import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, CARD, buyArgs, client, countTickets, futureStart, newEvent, P } from './util.js';

let t;
let c;
let sidP;
let sidA;
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidP = await c.login(P);
  sidA = await c.login(A);
});
after(async () => {
  await t.close();
});

const total = async () => (await t.db.query('SELECT count(*)::int AS n FROM tickets')).rows[0].n;
const cardsOf = (html) => [...html.matchAll(/<article data-testid="event-card" data-event-id="(evt_[0-9a-z]{8})"/g)].map((m) => m[1]);
const cardHtml = (html, id) => new RegExp(`<article data-testid="event-card" data-event-id="${id}".*?</article>`, 's').exec(html)?.[0];

test('F03-A1 (R02, F03-C13): a vitrine lista só eventos publicados e não cancelados, sem exigir login', async () => {
  const pub = await newEvent(t, { name: 'Publicado' });
  const draft = await newEvent(t, { name: 'Rascunho', publish: false });
  const cancelled = await newEvent(t, { name: 'Cancelado' });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelled.id]);

  const res = await c.get('/');
  assert.equal(res.statusCode, 200);
  const ids = cardsOf(res.body);
  assert.ok(ids.includes(pub.id));
  assert.ok(!ids.includes(draft.id));
  assert.ok(!ids.includes(cancelled.id));
  assert.ok(!res.body.includes('Rascunho'));
  const card = cardHtml(res.body, pub.id);
  assert.match(card, /Publicado/);
  assert.match(card, /R\$ 100,00/);
  assert.match(card, /Teatro Central/);
  assert.match(card, /data-available="5"/);
  assert.doesNotMatch(card, /Ingressos esgotados/);
});

test('F03-A3 (R07, F03-C03): lotação 1: a 2ª compra é 409 com Ingressos esgotados e a vitrine mostra o texto', async () => {
  const event = await newEvent(t, { capacity: 1, name: 'Pequeno' });
  const sidOther = await c.register('Outra Pessoa', 'outra.pessoa@x.test');
  const first = await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP);
  assert.equal(first.statusCode, 302);
  assert.equal(first.headers.location, '/my/tickets');
  const second = await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidOther);
  assert.equal(second.statusCode, 409);
  assert.match(second.body, /Ingressos esgotados/);
  assert.doesNotMatch(second.body, /data-testid="buy-form"/);

  const home = await c.get('/');
  assert.match(cardHtml(home.body, event.id), /Ingressos esgotados/);
  const detail = await c.get(`/events/${event.id}`);
  assert.equal(detail.statusCode, 200);
  assert.match(detail.body, /Ingressos esgotados/);
  assert.doesNotMatch(detail.body, /data-testid="buy-form"/);
});

test('F03-A2 (F03-C02): comprar redireciona rápido para /my/tickets; o ingresso nasce pending com 8 caracteres e o preço', async () => {
  const event = await newEvent(t, { capacity: 3, price: '350,00' });
  const detail = await c.get(`/events/${event.id}`);
  assert.equal(detail.statusCode, 200);
  assert.match(detail.body, /data-testid="buy-form"/);
  assert.match(detail.body, /name="cardNumber"/);
  assert.match(detail.body, /R\$ 350,00/);

  const started = Date.now();
  const res = await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, '/my/tickets');
  assert.ok(Date.now() - started < 1000, 'não espera o gateway');
  const row = (await t.db.query('SELECT * FROM tickets WHERE event_id = $1', [event.id])).rows[0];
  assert.equal(row.status, 'pending');
  assert.equal(row.code.length, 8);
  assert.equal(row.price_cents, 35000);
  assert.equal(row.channel, 'storefront');
  assert.equal(row.buyer_email, P);
});

test('F03-A6, XC-02 (F03-C06): "Meus ingressos" mostra evento, status e código; outro participante não vê', async () => {
  const sidNew = await c.register('Maria Nova', 'maria.nova@x.test');
  const event = await newEvent(t, { name: 'Festival de Inverno' });
  assert.equal((await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidNew)).statusCode, 302);
  const code = (await t.db.query('SELECT code FROM tickets WHERE event_id = $1', [event.id])).rows[0].code;

  const mine = await c.get('/my/tickets', sidNew);
  assert.equal(mine.statusCode, 200);
  const row = /<tr data-testid="ticket-row" data-status="pending"[^>]*>.*?<\/tr>/s.exec(mine.body)?.[0];
  assert.ok(row, 'linha pendente');
  assert.match(row, /data-testid="ticket-event">Festival de Inverno</);
  assert.match(row, new RegExp(`data-testid="ticket-code">${code}<`));
  assert.match(row, /Pendente/);

  const theirs = await c.get('/my/tickets', sidP);
  assert.doesNotMatch(theirs.body, new RegExp(code));
  assert.doesNotMatch(theirs.body, /Festival de Inverno/);

  // status atualizado aparece na lista
  const ticketId = (await t.db.query('SELECT id FROM tickets WHERE event_id = $1', [event.id])).rows[0].id;
  await t.ctx.services.purchases.settleTicket(ticketId, 'approved');
  assert.match((await c.get('/my/tickets', sidNew)).body, /data-status="confirmed"/);
});

test('F03-A7 (R02, F03-C07): rascunho e inexistente: 404 e nenhum ingresso; publicado: 302', async () => {
  const before = await total();
  const draft = await newEvent(t, { publish: false });
  assert.equal((await c.post(`/events/${draft.id}/buy`, { cardNumber: CARD }, sidP)).statusCode, 404);
  assert.equal((await c.post('/events/evt_00000000/buy', { cardNumber: CARD }, sidP)).statusCode, 404);
  assert.equal((await c.post('/events/qualquer-coisa/buy', { cardNumber: CARD }, sidP)).statusCode, 404);
  assert.equal((await c.get(`/events/${draft.id}`)).statusCode, 404);
  assert.equal((await c.get('/events/evt_00000000')).statusCode, 404);
  assert.equal(await total(), before);

  const cancelled = await newEvent(t);
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelled.id]);
  assert.equal((await c.post(`/events/${cancelled.id}/buy`, { cardNumber: CARD }, sidP)).statusCode, 404);
  assert.equal((await c.get(`/events/${cancelled.id}`)).statusCode, 404);
  assert.equal(await total(), before);

  const pub = await newEvent(t);
  assert.equal((await c.post(`/events/${pub.id}/buy`, { cardNumber: CARD }, sidP)).statusCode, 302);
});

test('F03-A8 (F03-C08): cartão inválido ou vazio: 422 com form-error e nenhum ingresso', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const before = await total();
  for (const cardNumber of ['123', '40000000000000012', '']) {
    const res = await c.post(`/events/${event.id}/buy`, { cardNumber }, sidP);
    assert.equal(res.statusCode, 422, cardNumber);
    assert.match(res.body, /data-testid="form-error"/);
    if (cardNumber) assert.ok(!res.body.includes(cardNumber));
  }
  const noField = await c.post(`/events/${event.id}/buy`, {}, sidP);
  assert.equal(noField.statusCode, 422);
  assert.equal(await total(), before);
  assert.equal(await t.ctx.services.seats.available(event.id), 2);
});

test('XC-02 (F03-C09): visitante vai para /login; organizador recebe 403; nenhum ingresso é criado', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const before = await total();
  const visitor = await c.post(`/events/${event.id}/buy`, { cardNumber: CARD });
  assert.equal(visitor.statusCode, 302);
  assert.equal(visitor.headers.location, '/login');
  assert.equal((await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidA)).statusCode, 403);
  assert.equal(await total(), before);

  const visitorTickets = await c.get('/my/tickets');
  assert.equal(visitorTickets.statusCode, 302);
  assert.equal(visitorTickets.headers.location, '/login');
  assert.equal((await c.get('/my/tickets', sidA)).statusCode, 403);
});

test('XC-03 (R03, F03-C10): preço editado não altera ingressos; lotação 1 é rejeitada (422) e 3 aceita (302)', async () => {
  const event = await newEvent(t, { capacity: 2, price: '100,00' });
  for (let i = 0; i < 2; i++) assert.equal((await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP)).statusCode, 302);
  const edit = (fields) =>
    c.post(
      `/organizer/events/${event.id}/edit`,
      { name: 'Show de Verão', startsAt: futureStart(30), location: 'Teatro Central', capacity: '2', price: '100,00', ...fields },
      sidA,
    );
  assert.equal((await edit({ price: '150,00' })).statusCode, 302);
  const prices = (await t.db.query('SELECT price_cents FROM tickets WHERE event_id = $1', [event.id])).rows.map((r) => r.price_cents);
  assert.deepEqual(prices, [10000, 10000]);

  const low = await edit({ capacity: '1', price: '150,00' });
  assert.equal(low.statusCode, 422);
  assert.match(low.body, /data-testid="form-error"/);
  assert.equal((await edit({ capacity: '3', price: '150,00' })).statusCode, 302);
  assert.equal((await t.db.query('SELECT capacity FROM events WHERE id = $1', [event.id])).rows[0].capacity, 3);

  // a próxima compra já usa o preço novo
  assert.equal((await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP)).statusCode, 302);
  assert.equal(
    (await t.db.query('SELECT price_cents FROM tickets WHERE event_id = $1 ORDER BY created_at DESC LIMIT 1', [event.id])).rows[0].price_cents,
    15000,
  );
});

test('XC-01 (F03-C11): participante e visitante continuam bloqueados em /organizer', async () => {
  assert.equal((await c.get('/organizer')).statusCode, 302);
  assert.equal((await c.get('/organizer', sidP)).statusCode, 403);
  assert.equal((await c.get('/organizer', sidA)).statusCode, 200);
});

test('F03-A1 (R05): a vitrine mostra as vagas disponíveis (cancelado some; recusa devolve a vaga)', async () => {
  const event = await newEvent(t, { capacity: 2 });
  const home = async () => cardHtml((await c.get('/')).body, event.id);
  assert.match(await home(), /data-available="2"/);
  const { ticket } = await t.ctx.services.purchases.purchase(buyArgs(event.id));
  assert.match(await home(), /data-available="1"/);
  await t.ctx.services.purchases.settleTicket(ticket.id, 'declined');
  assert.match(await home(), /data-available="2"/);
  assert.equal(await countTickets(t, event.id, ['declined']), 1);
});

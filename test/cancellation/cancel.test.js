import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, CARD, P, api, client, countsByStatus, dash, dbTicket, eventStatus, newEvent, snapshot, testid } from './util.js';

let t;
let c;
let sidA;
let sidP;
before(async () => {
  t = await setupTestApp(); // sem worker do gateway: os ingressos ficam exatamente no status que o teste montar
  c = client(t);
  sidA = await c.login(A);
  sidP = await c.login(P);
});
after(async () => {
  await t.close();
});

const cancelUrl = (e) => `/organizer/events/${e.id}/cancel`;
const manageUrl = (e) => `/organizer/events/${e.id}`;

// Evento com um ingresso de cada situação: pendente, confirmado, confirmado com check-in, recusado.
async function eventWithTickets(opts = {}) {
  const event = await newEvent(t, { capacity: 10, price: '50,00', ...opts });
  const { purchases } = t.ctx.services;
  const make = async () => (await purchases.purchase({ eventId: event.id, channel: 'storefront', buyerEmail: P, cardNumber: CARD })).ticket;
  const pending = await make();
  const confirmed = await make();
  await purchases.settleTicket(confirmed.id, 'approved');
  const checked = await make();
  await purchases.settleTicket(checked.id, 'approved');
  await t.db.query('UPDATE tickets SET checked_in = true WHERE id = $1', [checked.id]);
  const declined = await make();
  await purchases.settleTicket(declined.id, 'declined');
  return { event, pending, confirmed, checked, declined };
}

test('F07-A1/A2 (R11, F07-C01, F07-C02, F07-C07): cancelar publicado = 302; confirmados → refunded, pendentes → cancelled, recusados intactos', async () => {
  const { event, pending, confirmed, checked, declined } = await eventWithTickets();
  const res = await c.post(cancelUrl(event), {}, sidA);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, manageUrl(event));
  assert.equal(await eventStatus(t, event.id), 'cancelled');
  assert.equal((await dbTicket(t, pending.id)).status, 'cancelled');
  assert.equal((await dbTicket(t, confirmed.id)).status, 'refunded');
  assert.equal((await dbTicket(t, declined.id)).status, 'declined');
  // confirmado com check-in já feito: também é estornado; o check-in feito continua registrado
  const c2 = await dbTicket(t, checked.id);
  assert.equal(c2.status, 'refunded');
  assert.equal(c2.checked_in, true);
  assert.deepEqual(await countsByStatus(t, event.id), { cancelled: 1, refunded: 2, declined: 1 });
});

test('F07-A1 (R11, F07-C01): cancelar de novo = 409 sem erro 500 e sem tocar em nada (sem novo estorno)', async () => {
  const { event } = await eventWithTickets();
  assert.equal((await c.post(cancelUrl(event), {}, sidA)).statusCode, 302);
  const before = await snapshot(t, event.id);
  const { rows: [{ updated_at: updatedAt }] } = await t.db.query('SELECT updated_at FROM events WHERE id = $1', [event.id]);
  for (let i = 0; i < 3; i++) {
    const again = await c.post(cancelUrl(event), {}, sidA);
    assert.equal(again.statusCode, 409);
    assert.match(testid(again.body, 'cancel-message'), /já foi cancelado/);
  }
  assert.deepEqual(await snapshot(t, event.id), before);
  assert.equal(await eventStatus(t, event.id), 'cancelled');
  assert.deepEqual((await t.db.query('SELECT updated_at FROM events WHERE id = $1', [event.id])).rows[0].updated_at, updatedAt);
});

test('F07-A1 (R11, F07-C01): rascunho não cancela (409) e continua rascunho', async () => {
  const draft = await newEvent(t, { publish: false });
  const res = await c.post(cancelUrl(draft), {}, sidA);
  assert.equal(res.statusCode, 409);
  assert.match(testid(res.body, 'cancel-message'), /publicado/);
  assert.equal(await eventStatus(t, draft.id), 'draft');
});

test('F07-A1 (R11, F07-C01, F07-C05): depois de cancelado não edita, não republica e nenhuma rota reverte', async () => {
  const { event } = await eventWithTickets();
  await c.post(cancelUrl(event), {}, sidA);
  const edit = await c.post(`${manageUrl(event)}/edit`, { name: 'Novo nome', startsAt: '2099-01-01T10:00', location: 'X', capacity: '20', price: '10,00' }, sidA);
  assert.equal(edit.statusCode, 409);
  const publish = await c.post(`${manageUrl(event)}/publish`, {}, sidA);
  assert.equal(publish.statusCode, 409);
  const row = (await t.db.query('SELECT name, capacity, status FROM events WHERE id = $1', [event.id])).rows[0];
  assert.deepEqual(row, { name: 'Show de Verão', capacity: 10, status: 'cancelled' });
  assert.equal(t.app.hasRoute({ method: 'POST', url: `${manageUrl(event)}/reopen` }), false);
});

test('F07-A1 (R04, R11, F07-C05): a gestão mostra o botão com aviso de irreversível só enquanto publicado; cancelado abre 200 sem o botão', async () => {
  const event = await newEvent(t);
  const draft = await newEvent(t, { publish: false });
  const published = (await c.get(manageUrl(event), sidA)).body;
  assert.match(published, /data-testid="cancel-form"/);
  assert.match(published, new RegExp(`action="${cancelUrl(event)}"`));
  assert.match(published, /irrevers/);
  assert.match(published, /confirm\(/); // confirmação antes de enviar
  assert.doesNotMatch((await c.get(manageUrl(draft), sidA)).body, /data-testid="cancel-form"/);

  await c.post(cancelUrl(event), {}, sidA);
  const res = await c.get(manageUrl(event), sidA);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /data-testid="event-status" data-status="cancelled"/);
  assert.doesNotMatch(res.body, /data-testid="cancel-form"|data-testid="cancel-submit"/);
  assert.doesNotMatch(res.body, /data-testid="edit-form"/);
  assert.match(res.body, /data-testid="edit-blocked"/);
});

test('F07-A4 (R02, R11, XC-09, F07-C04): some da vitrine e da API; compra pela API e pela vitrine = 404 e nenhum ingresso novo', async () => {
  const { event } = await eventWithTickets();
  const other = await newEvent(t, { name: 'Outro Evento' });
  assert.match((await c.get('/')).body, new RegExp(event.id));
  assert.equal((await c.post(cancelUrl(event), {}, sidA)).statusCode, 302);

  const home = (await c.get('/')).body;
  assert.doesNotMatch(home, new RegExp(event.id));
  assert.match(home, new RegExp(other.id)); // os outros eventos continuam
  const partner = api(t);
  const list = partner.json(await partner.get('/api/partner/events'));
  assert.ok(!JSON.stringify(list).includes(event.id));
  assert.ok(JSON.stringify(list).includes(other.id));

  const before = await snapshot(t, event.id);
  const viaApi = await partner.post(`/api/partner/events/${event.id}/purchases`, { buyerEmail: 'ana@example.com', cardNumber: CARD });
  assert.equal(viaApi.statusCode, 404);
  assert.deepEqual(partner.json(viaApi), { error: 'event_not_available' });
  const viaWeb = await c.post(`/events/${event.id}/buy`, { cardNumber: CARD }, sidP);
  assert.equal(viaWeb.statusCode, 404);
  assert.deepEqual(await snapshot(t, event.id), before);
});

test('F07-A5 (R05, R10, R12, F07-C06): vagas = 0, painel com Estornados e check-in responde Evento cancelado', async () => {
  const event = await newEvent(t, { capacity: 5, price: '50,00' });
  const { purchases } = t.ctx.services;
  const mk = async (card) => (await purchases.purchase({ eventId: event.id, channel: 'partner', buyerEmail: 'p@x.com', cardNumber: card })).ticket;
  const slow = await mk('4000000000000003');
  const done = await mk(CARD);
  await purchases.settleTicket(done.id, 'approved');
  const { rows: [{ code }] } = await t.db.query('SELECT code FROM tickets WHERE id = $1', [done.id]);
  assert.deepEqual(dash((await c.get(manageUrl(event), sidA)).body), {
    confirmed: '1', pending: '1', checkins: '0', available: '3', revenue: 'R$ 50,00', refunded: '0',
  });

  await c.post(cancelUrl(event), {}, sidA);
  assert.equal(await t.ctx.services.seats.available(event.id), 0);
  assert.deepEqual(dash((await c.get(manageUrl(event), sidA)).body), {
    confirmed: '0', pending: '0', checkins: '0', available: '0', revenue: 'R$ 0,00', refunded: '1',
  });
  const checkin = await c.post(`${manageUrl(event)}/checkin`, { code }, sidA);
  assert.equal(testid(checkin.body, 'checkin-message'), 'Evento cancelado');
  assert.equal((await dbTicket(t, slow.id)).status, 'cancelled');
  assert.equal((await dbTicket(t, done.id)).checked_in, false);
});

test('F07-A3 (R11, XC-11): settleTicket depois do cancelamento não muda nada, nem approved nem declined', async () => {
  const { event, pending, confirmed } = await eventWithTickets();
  await c.post(cancelUrl(event), {}, sidA);
  const { settleTicket } = t.ctx.services.purchases;
  assert.equal(await settleTicket(pending.id, 'approved'), false);
  assert.equal(await settleTicket(pending.id, 'declined'), false);
  assert.equal(await settleTicket(confirmed.id, 'declined'), false);
  assert.equal((await dbTicket(t, pending.id)).status, 'cancelled');
  assert.equal((await dbTicket(t, confirmed.id)).status, 'refunded');
});

test('F07 (R11): cancelar só mexe nos ingressos do próprio evento', async () => {
  const a = await eventWithTickets();
  const b = await eventWithTickets();
  const beforeB = await snapshot(t, b.event.id);
  await c.post(cancelUrl(a.event), {}, sidA);
  assert.deepEqual(await snapshot(t, b.event.id), beforeB);
  assert.equal(await eventStatus(t, b.event.id), 'published');
});

test('F07: serviço ctx.services.cancellation.cancelEvent lido na requisição; erros tipados', async () => {
  const { cancelEvent } = t.ctx.services.cancellation;
  const event = await newEvent(t);
  await assert.rejects(cancelEvent('evt_zzzzzzzz', event.organizerId), { code: 'not_found' });
  await assert.rejects(cancelEvent(event.id, '00000000-0000-0000-0000-000000000000'), { code: 'not_found' });
  const out = await cancelEvent(event.id, event.organizerId);
  assert.deepEqual([out.refunded, out.cancelled], [0, 0]);
  await assert.rejects(cancelEvent(event.id, event.organizerId), { code: 'not_published', status: 'cancelled' });
});

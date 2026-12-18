import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { checkIn, MESSAGES } from '../../src/modules/checkin/checkin.js';
import { A, client, dbTicket, newEvent, newTicket, testid } from './util.js';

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

const post = async (eventId, code) => {
  const res = await c.post(`/organizer/events/${eventId}/checkin`, { code }, sidA);
  return { res, message: testid(res.body, 'checkin-message') };
};

test('F06-A1 (R10, F06-C01): as cinco mensagens exatas, pela web, em data-testid="checkin-message" (HTTP 200)', async () => {
  const event = await newEvent(t);
  const ok = await newTicket(t, event.id, { status: 'confirmed' });
  const pending = await newTicket(t, event.id, { status: 'pending' });

  let r = await post(event.id, ok.code);
  assert.equal(r.res.statusCode, 200);
  assert.equal(r.message, 'Entrada liberada');
  assert.equal((await dbTicket(t, ok.id)).checked_in, true);

  r = await post(event.id, ok.code);
  assert.equal(r.res.statusCode, 200);
  assert.equal(r.message, 'Ingresso já utilizado');

  r = await post(event.id, pending.code);
  assert.equal(r.message, 'Ingresso não confirmado');
  assert.equal((await dbTicket(t, pending.id)).checked_in, false);

  r = await post(event.id, 'ZZZZZZZZ');
  assert.equal(r.res.statusCode, 200);
  assert.equal(r.message, 'Ingresso inválido para este evento');

  r = await post(event.id, '');
  assert.equal(r.message, 'Ingresso inválido para este evento');

  assert.deepEqual(MESSAGES, {
    invalid: 'Ingresso inválido para este evento',
    cancelled: 'Evento cancelado',
    notConfirmed: 'Ingresso não confirmado',
    used: 'Ingresso já utilizado',
    released: 'Entrada liberada',
  });
});

test('F06-A1 (R10): o resultado vem na página de gestão re-renderizada, com painel e formulário', async () => {
  const event = await newEvent(t);
  const tk = await newTicket(t, event.id, { status: 'confirmed' });
  const { res } = await post(event.id, tk.code);
  assert.match(res.body, /data-testid="event-name"/);
  assert.match(res.body, /data-testid="dash-checkins">1</);
  assert.match(res.body, /data-testid="checkin-form"/);
  // um GET posterior não repete a mensagem
  const get = await c.get(`/organizer/events/${event.id}`, sidA);
  assert.ok(!get.body.includes('checkin-message'));
});

test('F06-A1 (R10): o código é comparado sem diferenciar maiúsculas e com trim', async () => {
  const event = await newEvent(t);
  const tk = await newTicket(t, event.id, { status: 'confirmed' });
  const { message } = await post(event.id, `  ${tk.code.toLowerCase()}  `);
  assert.equal(message, 'Entrada liberada');
  assert.equal((await post(event.id, tk.code)).message, 'Ingresso já utilizado');
});

test('F06-A2 (R10, F06-C02): ingresso confirmado de outro evento → inválido, e não é marcado', async () => {
  const e1 = await newEvent(t);
  const e2 = await newEvent(t, { name: 'Outro evento' });
  const other = await newTicket(t, e2.id, { status: 'confirmed' });
  const { message } = await post(e1.id, other.code);
  assert.equal(message, 'Ingresso inválido para este evento');
  assert.equal((await dbTicket(t, other.id)).checked_in, false);
  // mesma resposta de um código que não existe em lugar nenhum
  assert.equal((await post(e1.id, 'ZZZZZZZZ')).message, message);
});

test('F06-A1 (R10, R11, F07-A5, F06-C03): evento cancelado tem precedência sobre não confirmado e já utilizado', async () => {
  const event = await newEvent(t);
  const confirmed = await newTicket(t, event.id, { status: 'confirmed' });
  const used = await newTicket(t, event.id, { status: 'confirmed', checkedIn: true });
  const pending = await newTicket(t, event.id, { status: 'pending' });
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event.id]);
  for (const tk of [confirmed, used, pending]) assert.equal((await post(event.id, tk.code)).message, 'Evento cancelado');
  assert.equal((await dbTicket(t, confirmed.id)).checked_in, false);
  // código inexistente continua sendo a primeira situação
  assert.equal((await post(event.id, 'ZZZZZZZZ')).message, 'Ingresso inválido para este evento');
});

test('F06-A2 (R10, F06-C04): pending, declined, cancelled e refunded → não confirmado e nenhum é marcado', async () => {
  const event = await newEvent(t, { capacity: 10 });
  for (const status of ['pending', 'declined', 'cancelled', 'refunded']) {
    const tk = await newTicket(t, event.id, { status });
    assert.equal((await post(event.id, tk.code)).message, 'Ingresso não confirmado', status);
    assert.equal((await dbTicket(t, tk.id)).checked_in, false, status);
  }
});

test('F06-A1 (R10): ingresso estornado depois do check-in também não confirma (status manda sobre o uso)', async () => {
  const event = await newEvent(t);
  const tk = await newTicket(t, event.id, { status: 'confirmed', checkedIn: true });
  await t.db.query("UPDATE tickets SET status = 'refunded' WHERE id = $1", [tk.id]);
  assert.equal((await post(event.id, tk.code)).message, 'Ingresso não confirmado');
});

test('F06-A1 (R10, F06-C09): dois check-ins simultâneos do mesmo código liberam só um (serviço)', async () => {
  const event = await newEvent(t, { capacity: 10 });
  for (let round = 0; round < 10; round++) {
    const tk = await newTicket(t, event.id, { status: 'confirmed' });
    const results = await Promise.all(Array.from({ length: 8 }, () => checkIn(t.ctx, event.id, tk.code)));
    assert.equal(results.filter((r) => r.message === 'Entrada liberada').length, 1, `rodada ${round}`);
    assert.equal(results.filter((r) => r.message === 'Ingresso já utilizado').length, 7, `rodada ${round}`);
    assert.equal((await dbTicket(t, tk.id)).checked_in, true);
  }
});

test('F06-A1 (R10, F06-C09): dois POST simultâneos do mesmo código → um Entrada liberada e um Ingresso já utilizado (HTTP)', async () => {
  const event = await newEvent(t);
  const tk = await newTicket(t, event.id, { status: 'confirmed' });
  const rs = await Promise.all([post(event.id, tk.code), post(event.id, tk.code)]);
  assert.deepEqual(rs.map((r) => r.message).sort(), ['Entrada liberada', 'Ingresso já utilizado']);
  assert.ok(rs.every((r) => r.res.statusCode === 200));
});

test('F06-A1 (R10): campo code ausente ou não-texto não quebra (inválido, 200)', async () => {
  const event = await newEvent(t);
  const res = await c.post(`/organizer/events/${event.id}/checkin`, {}, sidA);
  assert.equal(res.statusCode, 200);
  assert.equal(testid(res.body, 'checkin-message'), 'Ingresso inválido para este evento');
  assert.equal((await checkIn(t.ctx, event.id, undefined)).result, 'invalid');
  assert.equal((await checkIn(t.ctx, event.id, ['A'])).result, 'invalid');
});

test('F06-A1 (R10): a mensagem é escapada (nada do código digitado é refletido)', async () => {
  const event = await newEvent(t);
  const res = await c.post(`/organizer/events/${event.id}/checkin`, { code: '<script>alert(1)</script>' }, sidA);
  assert.ok(!res.body.includes('<script>alert(1)'));
});

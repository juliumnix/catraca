import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, B, P, client, eventIdFrom, validFields } from './util.js';

let t;
let c;
let sidA;
let sidB;
let sidP;
let idA; // evento do organizador A
const NAME_A = 'Festival Exclusivo do Organizador A';
before(async () => {
  t = await setupTestApp();
  c = client(t);
  sidA = await c.login(A);
  sidB = await c.login(B);
  sidP = await c.login(P);
  idA = eventIdFrom(await c.post('/organizer/events', validFields({ name: NAME_A }), sidA));
});
after(async () => {
  await t.close();
});
afterEach(() => {
  t.ctx.ui.managementSections.length = 0;
});

test('F02-A6 (R04): a gestão do dono responde 200 com nome, status e formulário de edição (F02-C07)', async () => {
  const res = await c.get(`/organizer/events/${idA}`, sidA);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, new RegExp(NAME_A));
  assert.match(res.body, /data-testid="event-status" data-status="draft"/);
  assert.match(res.body, new RegExp(`data-testid="edit-form"`));
  assert.match(res.body, new RegExp(`action="/organizer/events/${idA}/edit"`));
  assert.match(res.body, /R\$ 100,00/);
  assert.match(res.body, new RegExp(`/organizer/events/${idA}/publish`)); // botão de publicar (rascunho)
});

test('F02-A6 (R04): publicado não mostra o botão de publicar; cancelado não mostra o formulário de edição', async () => {
  await c.post(`/organizer/events/${idA}/publish`, {}, sidA);
  let res = await c.get(`/organizer/events/${idA}`, sidA);
  assert.ok(!res.body.includes('/publish'));
  assert.match(res.body, /data-status="published"/);
  assert.match(res.body, /data-testid="edit-form"/);
  const id2 = eventIdFrom(await c.post('/organizer/events', validFields(), sidA));
  await t.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [id2]);
  res = await c.get(`/organizer/events/${id2}`, sidA);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /data-status="cancelled"/);
  assert.ok(!res.body.includes('data-testid="edit-form"'));
  await t.db.query("UPDATE events SET status = 'draft' WHERE id = $1", [idA]);
});

test('F02-A7 (R13): o organizador B não vê o evento de A na lista e recebe 404 sem dados na gestão (F02-C08)', async () => {
  const idB = eventIdFrom(await c.post('/organizer/events', validFields({ name: 'Evento do B' }), sidB));
  const list = await c.get('/organizer', sidB);
  assert.equal(list.statusCode, 200);
  assert.ok(!list.body.includes(NAME_A));
  assert.ok(!list.body.includes(idA));
  assert.match(list.body, /Evento do B/);
  assert.match(list.body, new RegExp(`/organizer/events/${idB}`));

  const mgmt = await c.get(`/organizer/events/${idA}`, sidB);
  assert.equal(mgmt.statusCode, 404);
  assert.ok(!mgmt.body.includes(NAME_A));
  assert.ok(!mgmt.body.includes('Teatro Central'));
  assert.ok(!mgmt.body.includes('R$ 100,00'));
  assert.ok(!mgmt.body.includes('edit-form'));

  // inexistente e de outro dono são indistinguíveis
  const missing = await c.get('/organizer/events/evt_zzzzzzzz', sidB);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body, mgmt.body);
  assert.equal((await c.get('/organizer/events/nao-e-id', sidA)).statusCode, 404);
});

test('F02-A7 (R13): a lista do organizador A mostra só os dele, com link e status', async () => {
  const res = await c.get('/organizer', sidA);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, new RegExp(NAME_A));
  assert.match(res.body, new RegExp(`href="/organizer/events/${idA}"`));
  assert.ok(!res.body.includes('Evento do B'));
  assert.match(res.body, /data-testid="event-row"/);
});

test('F02-A7 (R13): visitante → 302 /login e participante → 403, sem dados de evento (F02-C09)', async () => {
  const urls = [
    ['GET', '/organizer'],
    ['GET', '/organizer/events/new'],
    ['GET', `/organizer/events/${idA}`],
    ['POST', '/organizer/events'],
    ['POST', `/organizer/events/${idA}/edit`],
    ['POST', `/organizer/events/${idA}/publish`],
  ];
  for (const [method, url] of urls) {
    const call = (sid) =>
      method === 'GET' ? c.get(url, sid) : c.post(url, validFields({ name: 'Invasor' }), sid);
    const visitor = await call(undefined);
    assert.equal(visitor.statusCode, 302, `${method} ${url}`);
    assert.equal(visitor.headers.location, '/login', `${method} ${url}`);
    const participant = await call(sidP);
    assert.equal(participant.statusCode, 403, `${method} ${url}`);
    assert.ok(!participant.body.includes(NAME_A), `${method} ${url}`);
  }
  assert.equal((await t.db.query("SELECT count(*)::int AS n FROM events WHERE name = 'Invasor'")).rows[0].n, 0);
});

test('F02-A7 (R13): o formulário de novo evento abre para o organizador (200)', async () => {
  const res = await c.get('/organizer/events/new', sidA);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /data-testid="create-form"/);
});

test('XC-01 (F02-C11): fluxo do organizador — entra, cria evento e vê na própria lista', async () => {
  const login = await c.post('/login', { email: A, password: 'Catraca#2026' });
  assert.equal(login.headers.location, '/organizer');
  const sid = login.cookies.find((x) => x.name === 'sid').value;
  const created = await c.post('/organizer/events', validFields({ name: 'Fluxo XC-01' }), sid);
  assert.equal(created.statusCode, 302);
  const list = await c.get('/organizer', sid);
  assert.match(list.body, /Fluxo XC-01/);
});

test('XC-07 (F02-C12): ctx.ui.managementSections aparece na gestão do dono e não vaza para o outro organizador', async () => {
  const calls = [];
  t.ctx.ui.managementSections.push(async ({ event, user, request }) => {
    calls.push({ id: event.id, email: user.email, hasRequest: Boolean(request) });
    return `<section data-testid="secao-teste">Seção do evento ${event.id}</section>`;
  });
  t.ctx.ui.managementSections.push(() => '<section data-testid="secao-sincrona">segunda seção</section>');

  const own = await c.get(`/organizer/events/${idA}`, sidA);
  assert.equal(own.statusCode, 200);
  assert.match(own.body, new RegExp(`Seção do evento ${idA}`));
  assert.ok(own.body.indexOf('secao-teste') < own.body.indexOf('secao-sincrona'), 'ordem de registro');
  assert.deepEqual(calls, [{ id: idA, email: A, hasRequest: true }]);

  const other = await c.get(`/organizer/events/${idA}`, sidB);
  assert.equal(other.statusCode, 404);
  assert.ok(!other.body.includes('secao-teste'));
  assert.equal(calls.length, 1, 'a seção nem é chamada para quem não é dono');
});

test('XC-07: uma seção que falha não derruba a página de gestão', async () => {
  t.ctx.ui.managementSections.push(async () => {
    throw new Error('falha simulada');
  });
  t.ctx.ui.managementSections.push(() => '<section data-testid="depois">ok</section>');
  const res = await c.get(`/organizer/events/${idA}`, sidA);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /data-testid="depois"/);
});

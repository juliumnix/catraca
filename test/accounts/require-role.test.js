import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { buildApp } from '../../src/app.js';

// R13: requireRole('organizer') é o mesmo serviço que o F02 usa na área do organizador.
// O helper entrega o app já "ready", então monto um segundo app sobre o mesmo banco com rotas de teste.
let t;
let app;
before(async () => {
  t = await setupTestApp();
  const built = await buildApp({ config: t.ctx.config, db: t.db });
  app = built.app;
  const { requireRole } = built.ctx.services.accounts;
  app.get('/_t/organizer', { preHandler: requireRole('organizer') }, async (request) => ({ ok: true, user: request.user.email }));
  app.get('/_t/participant', { preHandler: requireRole('participant') }, async () => ({ ok: true }));
  await app.ready();
});
after(async () => {
  await app.close();
  await t.close();
});

async function sidFor(email) {
  const res = await app.inject({
    method: 'POST',
    url: '/login',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ email, password: 'Catraca#2026' }).toString(),
  });
  assert.equal(res.statusCode, 302);
  return res.cookies.find((c) => c.name === 'sid').value;
}
const get = (url, sid) => app.inject({ method: 'GET', url, cookies: sid ? { sid } : undefined });

test('F01-A3 (R13): visitante em rota de organizador → 302 /login', async () => {
  const res = await get('/_t/organizer');
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, '/login');
});

test('F01-A3 (R13): participante em rota de organizador → 403 Acesso negado', async () => {
  const res = await get('/_t/organizer', await sidFor('participante@catraca.test'));
  assert.equal(res.statusCode, 403);
  assert.match(res.body, /Acesso negado/);
  assert.ok(!res.body.includes('"ok"'));
});

test('F01-A3 (R13): organizador passa e request.user fica disponível', async () => {
  for (const email of ['organizador.a@catraca.test', 'organizador.b@catraca.test']) {
    const res = await get('/_t/organizer', await sidFor(email));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { ok: true, user: email });
  }
});

test('F01-A3: requireRole("participant") nega organizador e deixa o participante passar', async () => {
  assert.equal((await get('/_t/participant', await sidFor('organizador.a@catraca.test'))).statusCode, 403);
  assert.equal((await get('/_t/participant', await sidFor('participante@catraca.test'))).statusCode, 200);
  assert.equal((await get('/_t/participant')).statusCode, 302);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';

let t;
before(async () => {
  t = await setupTestApp();
});
after(async () => {
  await t.close();
});

const post = (url, payload, cookies) =>
  t.app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(payload).toString(),
    cookies,
  });
const sidOf = (res) => res.cookies.find((c) => c.name === 'sid');
const me = (sid) => t.app.inject({ method: 'GET', url: '/me', cookies: sid ? { sid } : undefined });

test('F01-A2: login, /me, logout e /me de novo', async () => {
  await post('/register', { name: 'Ana', email: 'ana@x.test', password: 'Segredo#123' });

  const login = await post('/login', { email: 'ana@x.test', password: 'Segredo#123' });
  assert.equal(login.statusCode, 302);
  const sid = sidOf(login)?.value;
  assert.ok(sid);

  const ok = await me(sid);
  assert.equal(ok.statusCode, 200);
  const body = ok.json();
  assert.equal(body.email, 'ana@x.test');
  assert.equal(body.role, 'participant');
  assert.equal(body.name, 'Ana');
  assert.ok(body.id);
  assert.equal(body.password_hash, undefined);

  const out = await post('/logout', {}, { sid });
  assert.equal(out.statusCode, 302);
  assert.equal((await t.db.query('SELECT count(*)::int AS n FROM sessions WHERE id = $1', [sid])).rows[0].n, 0);

  const after = await me(sid);
  assert.equal(after.statusCode, 302);
  assert.equal(after.headers.location, '/login');
});

test('F01-A2: /me sem cookie redireciona para /login', async () => {
  const res = await me();
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, '/login');
});

test('F01-A2: cookie sid inválido é tratado como visitante', async () => {
  for (const sid of ['abc', 'x'.repeat(64), "'; DROP TABLE users; --"]) {
    const res = await me(sid);
    assert.equal(res.statusCode, 302, sid);
  }
});

test('F01-A2: senha errada ou e-mail desconhecido dão 401 com form-error e sem sessão', async () => {
  const before = (await t.db.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n;
  for (const payload of [
    { email: 'ana@x.test', password: 'errada' },
    { email: 'ninguem@x.test', password: 'Segredo#123' },
    { email: 'ana@x.test' },
  ]) {
    const res = await post('/login', payload);
    assert.equal(res.statusCode, 401);
    assert.match(res.body, /data-testid="form-error"/);
    assert.equal(sidOf(res), undefined);
  }
  assert.equal((await t.db.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n, before);
});

test('F01-A2: o e-mail do login não diferencia maiúsculas', async () => {
  const res = await post('/login', { email: 'ANA@X.TEST', password: 'Segredo#123' });
  assert.equal(res.statusCode, 302);
  assert.ok(sidOf(res));
});

test('F01-A2: sessão expirada não autentica', async () => {
  const login = await post('/login', { email: 'ana@x.test', password: 'Segredo#123' });
  const sid = sidOf(login).value;
  assert.equal((await me(sid)).statusCode, 200);
  await t.db.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1", [sid]);
  assert.equal((await me(sid)).statusCode, 302);
});

test('F01-A2: o cookie de login tem expiração conforme SESSION_TTL_HOURS', async () => {
  const login = await post('/login', { email: 'ana@x.test', password: 'Segredo#123' });
  const sid = sidOf(login);
  assert.equal(sid.httpOnly, true);
  const hours = (new Date(sid.expires).getTime() - Date.now()) / 3600000;
  assert.ok(Math.abs(hours - t.ctx.config.sessionTtlHours) < 0.1, `expira em ${hours}h`);
});

test('XC-02: participante recém-cadastrado é o mesmo usuário em currentUser e /me', async () => {
  const reg = await post('/register', { name: 'Bia', email: 'bia@x.test', password: 'Segredo#123' });
  const sid = sidOf(reg).value;
  const res = await me(sid);
  assert.equal(res.json().email, 'bia@x.test');
  const viaService = await t.ctx.services.accounts.currentUser({ cookies: { sid } });
  assert.equal(viaService.id, res.json().id);
  assert.equal((await t.ctx.services.accounts.findById(viaService.id)).email, 'bia@x.test');
  assert.equal(await t.ctx.services.accounts.findById('nao-e-uuid'), null);
});

test('layout: barra muda conforme o papel', async () => {
  const layout = t.ctx.ui.layout;
  const visitor = layout({ title: 'T', user: null, body: '<p>x</p>' });
  assert.match(visitor, /Entrar/);
  assert.match(visitor, /Cadastrar/);
  assert.ok(!visitor.includes('Sair'));
  const participant = layout({ title: 'T', user: { name: 'P', role: 'participant' }, body: '' });
  assert.match(participant, /Meus ingressos/);
  assert.match(participant, /Sair/);
  assert.ok(!participant.includes('Área do organizador'));
  const organizer = layout({ title: 'T', user: { name: 'O', role: 'organizer' }, body: '' });
  assert.match(organizer, /Área do organizador/);
  assert.match(organizer, /Sair/);
  assert.match(layout({ title: '<b>', user: null, body: '' }), /&lt;b&gt;/);
});

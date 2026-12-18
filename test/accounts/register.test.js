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

const post = (url, payload) =>
  t.app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(payload).toString(),
  });
const sidOf = (res) => res.cookies.find((c) => c.name === 'sid');

test('F01-A1: cadastro cria participante, abre sessão e guarda hash scrypt', async () => {
  const res = await post('/register', { name: 'Ana', email: 'ana@x.test', password: 'Segredo#123' });
  assert.equal(res.statusCode, 302);
  const sid = sidOf(res);
  assert.ok(sid, 'cookie sid');
  assert.match(sid.value, /^[0-9a-f]{64}$/);
  assert.equal(sid.httpOnly, true);
  assert.equal(String(sid.sameSite).toLowerCase(), 'lax');
  assert.equal(sid.path, '/');

  const { rows } = await t.db.query("SELECT password_hash, role FROM users WHERE email = 'ana@x.test'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, 'participant');
  assert.ok(rows[0].password_hash.startsWith('scrypt$'));
  assert.ok(!rows[0].password_hash.includes('Segredo#123'));
});

test('F01-A1: e-mail repetido (mesmo em maiúsculas) é rejeitado com 409 e form-error', async () => {
  const res = await post('/register', { name: 'Ana 2', email: 'ANA@X.TEST', password: 'Segredo#123' });
  assert.equal(res.statusCode, 409);
  assert.match(res.body, /data-testid="form-error"/);
  assert.equal(sidOf(res), undefined);
  const { rows } = await t.db.query("SELECT count(*)::int AS n FROM users WHERE lower(email) = 'ana@x.test'");
  assert.equal(rows[0].n, 1);
});

test('F01-A1: dados inválidos dão 422 com form-error e não criam usuário', async () => {
  const before = (await t.db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  for (const payload of [
    { name: '', email: 'a@x.test', password: 'Segredo#123' },
    { name: 'A', email: 'sem-arroba', password: 'Segredo#123' },
    { name: 'A', email: 'b@x.test', password: '123' },
    { name: 'A', email: 'b@x.test' },
  ]) {
    const res = await post('/register', payload);
    assert.equal(res.statusCode, 422, JSON.stringify(payload));
    assert.match(res.body, /data-testid="form-error"/);
  }
  assert.equal((await t.db.query('SELECT count(*)::int AS n FROM users')).rows[0].n, before);
});

test('F01-A1: o HTML devolvido escapa o que o usuário digitou', async () => {
  const res = await post('/register', { name: '<script>x</script>', email: 'invalido"<b>', password: 'Segredo#123' });
  assert.equal(res.statusCode, 422);
  assert.ok(!res.body.includes('<script>x</script>'));
  assert.ok(!res.body.includes('invalido"<b>'));
});

test('F01-A5 (R13): o campo role do formulário é ignorado', async () => {
  const res = await post('/register', { name: 'X', email: 'x@x.test', password: 'Segredo#123', role: 'organizer' });
  assert.equal(res.statusCode, 302);
  const { rows } = await t.db.query("SELECT role FROM users WHERE email = 'x@x.test'");
  assert.equal(rows[0].role, 'participant');
});

test('F01-A5 (R13): não existe rota de cadastro de organizador', async () => {
  for (const url of ['/register/organizer', '/organizer/register']) {
    for (const method of ['GET', 'POST']) {
      const res = await t.app.inject({ method, url });
      assert.equal(res.statusCode, 404, `${method} ${url}`);
    }
  }
});

test('F01-A1: GET /register mostra o formulário com os campos name, email e password', async () => {
  const res = await t.app.inject({ method: 'GET', url: '/register' });
  assert.equal(res.statusCode, 200);
  for (const field of ['name', 'email', 'password']) assert.match(res.body, new RegExp(`name="${field}"`));
});

test('F01-C10: /health segue respondendo com o módulo accounts carregado', async () => {
  const res = await t.app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'ok' });
});

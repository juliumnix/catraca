import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';

const expected = [
  ['organizador.a@catraca.test', 'organizer'],
  ['organizador.b@catraca.test', 'organizer'],
  ['participante@catraca.test', 'participant'],
];

test('F01-A4: a seed cria 2 organizadores e 1 participante e é idempotente', async () => {
  const t = await setupTestApp(); // seed rodou uma vez
  try {
    const accounts = t.modules.find((m) => m.name === 'accounts');
    await accounts.seed(t.ctx);
    await accounts.seed(t.ctx);
    const { rows } = await t.db.query('SELECT email, role FROM users ORDER BY email');
    assert.deepEqual(
      rows.map((r) => [r.email, r.role]),
      expected,
    );
  } finally {
    await t.close();
  }
});

test('F01-A4: a seed não altera conta já existente', async () => {
  const t = await setupTestApp();
  try {
    const before = (await t.db.query("SELECT id, password_hash FROM users WHERE email = 'participante@catraca.test'")).rows[0];
    await t.modules.find((m) => m.name === 'accounts').seed(t.ctx);
    const after = (await t.db.query("SELECT id, password_hash FROM users WHERE email = 'participante@catraca.test'")).rows[0];
    assert.deepEqual(after, before);
  } finally {
    await t.close();
  }
});

test('F01-A4: as 3 contas da seed entram com Catraca#2026 e /me mostra o papel certo', async () => {
  const t = await setupTestApp();
  try {
    for (const [email, role] of expected) {
      const login = await t.app.inject({
        method: 'POST',
        url: '/login',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ email, password: 'Catraca#2026' }).toString(),
      });
      assert.equal(login.statusCode, 302, email);
      const sid = login.cookies.find((c) => c.name === 'sid').value;
      const me = await t.app.inject({ method: 'GET', url: '/me', cookies: { sid } });
      assert.equal(me.json().role, role, email);
      assert.equal(me.json().email, email);
    }
  } finally {
    await t.close();
  }
});

test('F01-A4: seed rodando em paralelo não duplica nem falha', async () => {
  const t = await setupTestApp({ seed: false });
  try {
    const accounts = t.modules.find((m) => m.name === 'accounts');
    await Promise.all([accounts.seed(t.ctx), accounts.seed(t.ctx), accounts.seed(t.ctx)]);
    assert.equal((await t.db.query('SELECT count(*)::int AS n FROM users')).rows[0].n, 3);
  } finally {
    await t.close();
  }
});

test('F01-A4: o módulo accounts exporta { name, register, seed }', async () => {
  const mod = await import('../../src/modules/accounts/index.js');
  assert.equal(mod.name, 'accounts');
  assert.equal(typeof mod.register, 'function');
  assert.equal(typeof mod.seed, 'function');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { migrate } from '../../src/migrate.js';

test('o app sobe contra um banco limpo e responde /health', async () => {
  const t = await setupTestApp();
  try {
    const res = await t.app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: 'ok' });
  } finally {
    await t.close();
  }
});

test('as migrações podem rodar de novo sem erro', async () => {
  const t = await setupTestApp({ seed: false });
  try {
    await migrate(t.db);
    await migrate(t.db);
    const { rows } = await t.db.query('SELECT count(*)::int AS n FROM schema_migrations');
    assert.ok(rows[0].n >= 0);
  } finally {
    await t.close();
  }
});

test('ctx expõe serviços, ui e hooks do núcleo', async () => {
  const t = await setupTestApp({ seed: false });
  try {
    const seen = [];
    t.ctx.hooks.onTicketCreated((p) => seen.push(p));
    await t.ctx.hooks.emitTicketCreated({ ticket: { id: 'tkt_x' }, cardNumber: '4000000000000001' });
    assert.equal(seen.length, 1);
    assert.equal(typeof t.ctx.ui.layout, 'function');
    assert.ok(Array.isArray(t.ctx.ui.managementSections)); // os módulos (F06, F07) empurram as próprias seções
  } finally {
    await t.close();
  }
});

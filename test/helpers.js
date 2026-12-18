import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { buildApp } from '../src/app.js';

// Cria o banco de testes (nome vindo de DATABASE_URL) se ele ainda não existir.
async function ensureDatabase(databaseUrl) {
  const url = new URL(databaseUrl);
  const name = url.pathname.slice(1);
  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (!rowCount) await admin.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`);
  } finally {
    await admin.end();
  }
}

// Sobe o app contra um banco limpo (schema recriado). Os testes rodam em série (--test-concurrency=1).
//   const t = await setupTestApp();  const res = await t.app.inject({ method: 'GET', url: '/health' });  await t.close();
export async function setupTestApp({ config: overrides = {}, seed = true, start = false } = {}) {
  const config = { ...loadConfig(process.env), gatewayDelayScale: 0.001, ...overrides };
  await ensureDatabase(config.databaseUrl);
  const db = createDb(config.databaseUrl);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(db);
  const built = await buildApp({ config, db });
  if (seed) for (const m of built.modules) await m.seed?.(built.ctx);
  if (start) for (const m of built.modules) await m.start?.(built.ctx);
  await built.app.ready();
  return {
    ...built,
    db,
    close: async () => {
      await built.app.close();
      await db.close();
    },
  };
}

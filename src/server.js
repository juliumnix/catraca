import { loadConfig } from './config.js';
import { createDb, waitForDb } from './db.js';
import { migrate } from './migrate.js';
import { buildApp } from './app.js';

const config = loadConfig();
const db = createDb(config.databaseUrl);

await waitForDb(db);
await migrate(db);

const { app, ctx, modules } = await buildApp({ config, db, logger: true });
for (const m of modules) await m.seed?.(ctx); // idempotente: roda em toda subida
for (const m of modules) await m.start?.(ctx); // workers

const shutdown = async () => {
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: config.port, host: '0.0.0.0' });

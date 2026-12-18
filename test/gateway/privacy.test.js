import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { setupTestApp } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { createWorker } from '../../src/modules/gateway/worker.js';
import { buyArgs, client, jobsOf, newEvent, P, sleep, waitFor, statusOf } from './util.js';

let t;
before(async () => {
  t = await setupTestApp(); // worker parado: cada teste decide quem liquida
});
after(async () => {
  await t.close();
});

const CARDS = ['4929123412341231', '4929123412341232', '4929123412341233', '4929123412341234', '4929123412341239'];

test('F04-A4 (regra 5, F04-C06): o cartÃ£o nunca Ã© gravado: payment_jobs sÃ³ tem o desfecho e nenhuma tabela contÃ©m o nÃºmero', async () => {
  const event = await newEvent(t, { capacity: 10 });
  const ids = [];
  for (const cardNumber of CARDS) ids.push((await t.ctx.services.purchases.purchase(buyArgs(event.id, { cardNumber }))).ticket.id);
  await sleep(100); // todos os atrasos escalados (2–40 ms) já venceram
  assert.equal(await createWorker(t.ctx).tick(), CARDS.length);

  const { rows: cols } = await t.db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'payment_jobs' ORDER BY ordinal_position");
  assert.deepEqual(
    cols.map((c) => c.column_name),
    ['id', 'ticket_id', 'outcome', 'due_at', 'processed_at'],
  );
  for (const id of ids) {
    const [job] = await jobsOf(t, id);
    assert.ok(['approved', 'declined'].includes(job.outcome));
    assert.ok(!JSON.stringify(job).includes('49291234'), 'job sem pedaÃ§o do cartÃ£o');
  }
  // varre toda coluna textual, numÃ©rica ou temporal de todas as tabelas, convertida para texto
  const { rows: all } = await t.db.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'");
  for (const { table_name, column_name } of all) {
    for (const card of CARDS) {
      const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM "${table_name}" WHERE "${column_name}"::text LIKE '%' || $1 || '%'`, [card]);
      assert.equal(rows[0].n, 0, `${table_name}.${column_name} contÃ©m o cartÃ£o`);
    }
  }
});

test('F04-A4 (regra 5): o cartÃ£o nÃ£o aparece nos logs, nem quando a liquidaÃ§Ã£o falha', async () => {
  let logs = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logs += chunk.toString();
      cb();
    },
  });
  const noisy = await buildApp({ config: t.ctx.config, db: t.db, logger: { level: 'trace', stream } });
  await noisy.app.ready();
  for (const m of noisy.modules) await m.start?.(noisy.ctx);
  try {
    // faz o worker deste app falhar em um ingresso para exercitar o log de erro
    const real = noisy.ctx.services.purchases.settleTicket;
    noisy.ctx.services.purchases.settleTicket = async () => {
      throw new Error('falha simulada');
    };
    const c = client({ app: noisy.app });
    const sid = await c.login(P);
    const event = await newEvent(t, { capacity: 5 });
    const card = '5555444433332221';
    const res = await c.post(`/events/${event.id}/buy`, { cardNumber: card }, sid);
    assert.equal(res.statusCode, 302);
    await waitFor(() => logs.includes('falha ao liquidar'), { what: 'log de falha do worker' });
    noisy.ctx.services.purchases.settleTicket = real;
    const { rows } = await t.db.query('SELECT id FROM tickets WHERE event_id = $1', [event.id]);
    await waitFor(async () => (await statusOf(t, rows[0].id)) !== 'pending', { what: 'liquidaÃ§Ã£o depois da falha' });
    assert.ok(logs.length > 0);
    assert.ok(!logs.includes(card) && !logs.includes(card.slice(-8)), 'o cartÃ£o nÃ£o estÃ¡ nos logs');
  } finally {
    await noisy.app.close();
  }
});

test('F04-A4 (F04-C06): sem chave real, sem segredo e sem chamada de rede no mÃ³dulo do gateway', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'modules', 'gateway');
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/secret|api[_-]?key|https?:\/\/|fetch\(|node:https?|node:net/i.test(src), `${f} parece usar rede ou credencial`);
    assert.ok(!/process\.env/.test(src), `${f} lÃª variÃ¡vel de ambiente direto (a escala vem de ctx.config)`);
  }
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { setupTestApp } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { buyArgs, client, newEvent, P } from './util.js';

let t;
before(async () => {
  t = await setupTestApp();
});
after(async () => {
  await t.close();
});

const CARD = '4929123412341234';

test('F03-C12 (XC-04 parte F03): o hook roda uma vez por compra, depois do commit, com {ticket, cardNumber}', async () => {
  const event = await newEvent(t, { capacity: 3 });
  const calls = [];
  t.ctx.hooks.onTicketCreated(async (payload) => {
    // depois do COMMIT: outra conexão do pool já enxerga o ingresso
    const { rows } = await t.db.query('SELECT status FROM tickets WHERE id = $1', [payload.ticket.id]);
    calls.push({ payload, visible: rows[0]?.status });
  });

  const { ticket } = await t.ctx.services.purchases.purchase(buyArgs(event.id, { cardNumber: CARD }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.ticket.id, ticket.id);
  assert.equal(calls[0].payload.ticket.status, 'pending');
  assert.equal(calls[0].payload.cardNumber, CARD);
  assert.equal(calls[0].visible, 'pending');

  // compras rejeitadas não disparam o hook
  await assert.rejects(t.ctx.services.purchases.purchase(buyArgs(event.id, { cardNumber: '123' })), { code: 'invalid_request' });
  await assert.rejects(t.ctx.services.purchases.purchase(buyArgs('evt_00000000')), { code: 'event_not_available' });
  await t.ctx.services.purchases.purchase(buyArgs(event.id));
  await t.ctx.services.purchases.purchase(buyArgs(event.id));
  await assert.rejects(t.ctx.services.purchases.purchase(buyArgs(event.id)), { code: 'sold_out' });
  assert.equal(calls.length, 3);
});

test('F03-C12: o erro de um assinante não derruba a compra e o ingresso continua pendente', async () => {
  const event = await newEvent(t, { capacity: 2 });
  t.ctx.hooks.onTicketCreated(async () => {
    throw new Error('assinante quebrado');
  });
  const { ticket } = await t.ctx.services.purchases.purchase(buyArgs(event.id));
  assert.equal(ticket.status, 'pending');
  assert.equal((await t.db.query('SELECT status FROM tickets WHERE id = $1', [ticket.id])).rows[0].status, 'pending');
});

test('F03-C12 (regra 5): o número do cartão não aparece no banco nem nos logs, em compra boa ou rejeitada', async () => {
  let logs = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logs += chunk.toString();
      cb();
    },
  });
  const noisy = await buildApp({ config: t.ctx.config, db: t.db, logger: { level: 'trace', stream } });
  await noisy.app.ready();
  try {
    const c = { app: noisy.app };
    const login = await noisy.app.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ email: P, password: 'Catraca#2026' }).toString(),
    });
    const sid = login.cookies.find((x) => x.name === 'sid').value;
    const event = await newEvent(t, { capacity: 2 });
    const post = (cardNumber) =>
      c.app.inject({
        method: 'POST',
        url: `/events/${event.id}/buy`,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ cardNumber }).toString(),
        cookies: { sid },
      });
    const bad = '41111111111111119'; // 17 dígitos
    assert.equal((await post(CARD)).statusCode, 302);
    const rejected = await post(bad);
    assert.equal(rejected.statusCode, 422);
    assert.ok(!rejected.body.includes(bad), 'a página de erro não devolve o cartão digitado');

    assert.ok(logs.length > 0, 'houve log de requisição');
    assert.ok(!logs.includes(CARD) && !logs.includes(bad), 'o cartão não está nos logs');
  } finally {
    await noisy.app.close();
  }

  // nenhuma coluna de nenhuma tabela guarda o cartão
  const { rows: cols } = await t.db.query(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('text','character varying')",
  );
  for (const { table_name, column_name } of cols) {
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM "${table_name}" WHERE "${column_name}" LIKE '%' || $1 || '%'`, [CARD]);
    assert.equal(rows[0].n, 0, `${table_name}.${column_name} contém o cartão`);
  }
  const { rows: ticketCols } = await t.db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'tickets'");
  assert.ok(!ticketCols.some((r) => /card|cart/i.test(r.column_name)), 'tickets não tem coluna de cartão');
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { A, CARD, P, client, countsByStatus, newEvent } from './util.js';

// R11 / F07-A2 / XC-10: o prazo do brief é 10 s; o cancelamento completo (evento + ingressos) tem de ser efetivo bem antes,
// mesmo com centenas de ingressos.
let t;
let c;
let sidA;
before(async () => {
  t = await setupTestApp(); // sem worker: os ingressos ficam no status montado pelo teste
  c = client(t);
  sidA = await c.login(A);
});
after(async () => {
  await t.close();
});

test('F07-A2 (R11, XC-10, F07-C02): cancelar evento com 200 ingressos (confirmados, pendentes, recusados) fica efetivo bem abaixo de 10 s', async (tc) => {
  const event = await newEvent(t, { capacity: 300, price: '50,00' });
  const { purchases } = t.ctx.services;
  const expected = { refunded: 0, cancelled: 0, declined: 0 };
  for (let i = 0; i < 200; i++) {
    const { ticket } = await purchases.purchase({ eventId: event.id, channel: i % 2 ? 'partner' : 'storefront', buyerEmail: P, cardNumber: CARD });
    if (i % 5 < 2) {
      await purchases.settleTicket(ticket.id, 'approved');
      expected.refunded++;
    } else if (i % 5 === 2) {
      await purchases.settleTicket(ticket.id, 'declined');
      expected.declined++;
    } else expected.cancelled++;
  }
  assert.equal(expected.refunded + expected.cancelled + expected.declined, 200);

  const started = Date.now();
  const res = await c.post(`/organizer/events/${event.id}/cancel`, {}, sidA);
  const elapsed = Date.now() - started;
  assert.equal(res.statusCode, 302);
  tc.diagnostic(`cancelamento de 200 ingressos: ${elapsed} ms`);
  assert.ok(elapsed < 3_000, `cancelamento levou ${elapsed} ms`);

  // efetivo ao voltar da resposta: nada a esperar
  assert.deepEqual(await countsByStatus(t, event.id), expected);
  const { rows } = await t.db.query("SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending','confirmed')", [event.id]);
  assert.equal(rows[0].n, 0);
});

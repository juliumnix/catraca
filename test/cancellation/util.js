// Utilitários dos testes do F07 (este arquivo não é um teste: não casa com *.test.js).
export { A, B, P, CARD, client, dash, dbTicket, testid, userId, futureStart } from '../checkin/util.js';
export { KEY, api } from '../partner/util.js';
import { newEvent as baseEvent } from '../checkin/util.js';

export const newEvent = baseEvent;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Repete `fn` até devolver algo truthy ou estourar o prazo.
export async function waitFor(fn, { timeoutMs = 5_000, everyMs = 10, what = 'condição' } = {}) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`tempo esgotado esperando: ${what}`);
    await sleep(everyMs);
  }
}

export const statusOf = async (t, ticketId) => (await t.db.query('SELECT status FROM tickets WHERE id = $1', [ticketId])).rows[0].status;
export const eventStatus = async (t, eventId) => (await t.db.query('SELECT status FROM events WHERE id = $1', [eventId])).rows[0].status;
export const countsByStatus = async (t, eventId) =>
  Object.fromEntries(
    (await t.db.query('SELECT status, count(*)::int AS n FROM tickets WHERE event_id = $1 GROUP BY status', [eventId])).rows.map((r) => [r.status, r.n]),
  );
export const snapshot = async (t, eventId) =>
  (await t.db.query('SELECT id, status, checked_in FROM tickets WHERE event_id = $1 ORDER BY id', [eventId])).rows;

// Utilitários dos testes do F04 (este arquivo não é um teste: não casa com *.test.js).
export { buyArgs, client, newEvent, userId, P, CARD } from '../purchases/util.js';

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
export const jobsOf = async (t, ticketId) => (await t.db.query('SELECT * FROM payment_jobs WHERE ticket_id = $1', [ticketId])).rows;

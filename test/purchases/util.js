// Utilitários dos testes do F03 (este arquivo não é um teste: não casa com *.test.js).
export const PASSWORD = 'Catraca#2026';
export const A = 'organizador.a@catraca.test';
export const P = 'participante@catraca.test';
export const CARD = '4000000000000001';

const form = (payload) => new URLSearchParams(payload).toString();

// Início válido (R01): daqui a `days` dias, no formato do campo datetime-local (horário de Brasília).
export function futureStart(days = 30) {
  const d = new Date(Date.now() + days * 86_400_000 - 3 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

export const userId = async (t, email) => (await t.db.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;

// Cria (pelo serviço do F02) um evento do organizador A; `publish: false` deixa em rascunho.
export async function newEvent(t, { capacity = 5, price = '100,00', publish = true, name = 'Show de Verão' } = {}) {
  const organizerId = await userId(t, A);
  const { events } = t.ctx.services;
  const event = await events.create(organizerId, { name, startsAt: futureStart(30), location: 'Teatro Central', capacity: String(capacity), price });
  if (publish) await events.publish(event.id, organizerId);
  return event;
}

export const buyArgs = (eventId, over = {}) => ({ eventId, channel: 'storefront', buyerEmail: 'participante@catraca.test', cardNumber: CARD, ...over });

export const countTickets = async (t, eventId, statuses) =>
  (
    await t.db.query(
      statuses
        ? 'SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status = ANY($2)'
        : 'SELECT count(*)::int AS n FROM tickets WHERE event_id = $1',
      statuses ? [eventId, statuses] : [eventId],
    )
  ).rows[0].n;

export const countOccupying = (t, eventId) => countTickets(t, eventId, ['pending', 'confirmed']);

// Cliente HTTP (app.inject) com sessão por cookie `sid`.
export function client(t) {
  const app = t.app;
  async function login(email, password = PASSWORD) {
    const res = await app.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form({ email, password }),
    });
    if (res.statusCode !== 302) throw new Error(`login falhou para ${email}: ${res.statusCode}`);
    return res.cookies.find((c) => c.name === 'sid').value;
  }
  async function register(name, email, password = PASSWORD) {
    await app.inject({
      method: 'POST',
      url: '/register',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form({ name, email, password }),
    });
    return login(email, password);
  }
  const get = (url, sid) => app.inject({ method: 'GET', url, cookies: sid ? { sid } : undefined });
  const post = (url, payload, sid) =>
    app.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form(payload ?? {}),
      cookies: sid ? { sid } : undefined,
    });
  return { login, register, get, post };
}

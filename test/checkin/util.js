// Utilitários dos testes do F06 (este arquivo não é um teste: não casa com *.test.js).
export const PASSWORD = 'Catraca#2026';
export const A = 'organizador.a@catraca.test';
export const B = 'organizador.b@catraca.test';
export const P = 'participante@catraca.test';
export const CARD = '4000000000000001';

const form = (payload) => new URLSearchParams(payload).toString();

export function futureStart(days = 30) {
  const d = new Date(Date.now() + days * 86_400_000 - 3 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

export const userId = async (t, email) => (await t.db.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;

// Evento do organizador `owner` (padrão A), criado pelo serviço do F02; publicado por padrão.
export async function newEvent(t, { capacity = 3, price = '100,00', publish = true, owner = A, name = 'Show de Verão' } = {}) {
  const organizerId = await userId(t, owner);
  const { events } = t.ctx.services;
  const event = await events.create(organizerId, { name, startsAt: futureStart(30), location: 'Teatro Central', capacity: String(capacity), price });
  if (publish) await events.publish(event.id, organizerId);
  return event;
}

// Compra pelo serviço (nasce pendente) e, conforme `status`, assenta/atualiza direto. Sem depender de F04/F07.
export async function newTicket(t, eventId, { status = 'pending', channel = 'storefront', checkedIn = false } = {}) {
  const { purchases } = t.ctx.services;
  const { ticket } = await purchases.purchase({ eventId, channel, buyerEmail: P, cardNumber: CARD });
  if (status === 'confirmed') await purchases.settleTicket(ticket.id, 'approved');
  else if (status === 'declined') await purchases.settleTicket(ticket.id, 'declined');
  else if (status !== 'pending') await t.db.query('UPDATE tickets SET status = $2 WHERE id = $1', [ticket.id, status]);
  if (checkedIn) await t.db.query('UPDATE tickets SET checked_in = true WHERE id = $1', [ticket.id]);
  return ticket;
}

export const dbTicket = async (t, id) => (await t.db.query('SELECT * FROM tickets WHERE id = $1', [id])).rows[0];

// Lê o texto de um data-testid (elemento simples, sem filhos).
export const testid = (html, id) => new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html)?.[1];

export const dash = (html) => ({
  confirmed: testid(html, 'dash-confirmed'),
  pending: testid(html, 'dash-pending'),
  checkins: testid(html, 'dash-checkins'),
  available: testid(html, 'dash-available'),
  revenue: testid(html, 'dash-revenue'),
  refunded: testid(html, 'dash-refunded'),
});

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
  const get = (url, sid) => app.inject({ method: 'GET', url, cookies: sid ? { sid } : undefined });
  const post = (url, payload, sid) =>
    app.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form(payload ?? {}),
      cookies: sid ? { sid } : undefined,
    });
  return { login, get, post };
}

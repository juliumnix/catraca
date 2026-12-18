// Utilitários dos testes do F05 (este arquivo não é um teste: não casa com *.test.js).
export const KEY = 'catraca-partner-dev-key';
export const A = 'organizador.a@catraca.test';
export const P = 'participante@catraca.test';
export const CARD = '4000000000000001';

// Início válido (R01): daqui a `days` dias, no formato do campo datetime-local (horário de Brasília).
export function futureStart(days = 30) {
  const d = new Date(Date.now() + days * 86_400_000 - 3 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

export const userId = async (t, email) => (await t.db.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;

// Cria (pelo serviço do F02) um evento do organizador A; `publish: false` deixa em rascunho.
export async function newEvent(t, { capacity = 5, price = '100,00', publish = true, name = 'Show de Verão', startsAt } = {}) {
  const organizerId = await userId(t, A);
  const { events } = t.ctx.services;
  const event = await events.create(organizerId, { name, startsAt: startsAt ?? futureStart(30), location: 'Teatro Central', capacity: String(capacity), price });
  if (publish) await events.publish(event.id, organizerId);
  return event;
}

// Cliente HTTP (app.inject) da API de parceiros. `key: null` não envia o cabeçalho X-Api-Key.
export function api(t, { key = KEY } = {}) {
  const headers = (extra = {}) => ({ ...(key == null ? {} : { 'x-api-key': key }), ...extra });
  const json = (res) => (res.body ? JSON.parse(res.body) : undefined);
  return {
    get: (url) => t.app.inject({ method: 'GET', url, headers: headers() }),
    // `body` objeto → JSON; string → enviada como está (para JSON malformado); undefined → sem corpo.
    post: (url, body, extra = {}) =>
      t.app.inject({
        method: 'POST',
        url,
        headers: headers(body === undefined ? extra : { 'content-type': 'application/json', ...extra }),
        payload: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }),
    json,
  };
}

export const buy = (eventId, over = {}) => ({ buyerEmail: 'ana@example.com', cardNumber: CARD, ...over });

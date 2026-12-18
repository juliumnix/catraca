// Utilitários dos testes do F02 (este arquivo não é um teste: não casa com *.test.js).
export const PASSWORD = 'Catraca#2026';
export const A = 'organizador.a@catraca.test';
export const B = 'organizador.b@catraca.test';
export const P = 'participante@catraca.test';

const form = (payload) => new URLSearchParams(payload).toString();

// Início válido: daqui a `days` dias, no formato do campo datetime-local (horário de Brasília).
export function futureStart(days = 30) {
  const d = new Date(Date.now() + days * 86_400_000 - 3 * 3_600_000);
  return d.toISOString().slice(0, 16);
}
export function pastStart(days = 1) {
  return futureStart(-days);
}

export const validFields = (over = {}) => ({
  name: 'Show de Verão',
  startsAt: futureStart(30),
  location: 'Teatro Central',
  capacity: '2',
  price: '100,00',
  ...over,
});

export function client(t) {
  const app = t.app;
  async function login(email) {
    const res = await app.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form({ email, password: PASSWORD }),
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
      payload: form(payload),
      cookies: sid ? { sid } : undefined,
    });
  return { login, get, post };
}

export async function userId(t, email) {
  return (await t.db.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;
}

export const eventIdFrom = (res) => /\/organizer\/events\/(evt_[0-9a-z]{8})$/.exec(res.headers.location)?.[1];

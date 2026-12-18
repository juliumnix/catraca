import { hash } from './password.js';

// docs/arquitetura.md: as 3 contas da seed (R13: organizadores só existem por aqui).
export const SEED_PASSWORD = 'Catraca#2026';
export const SEED_USERS = [
  { name: 'Organizador A', email: 'organizador.a@catraca.test', role: 'organizer' },
  { name: 'Organizador B', email: 'organizador.b@catraca.test', role: 'organizer' },
  { name: 'Participante', email: 'participante@catraca.test', role: 'participant' },
];

// Idempotente: roda em toda subida; contas já existentes não são alteradas nem duplicadas.
export async function seedAccounts(ctx) {
  for (const u of SEED_USERS) {
    const { rowCount } = await ctx.db.query('SELECT 1 FROM users WHERE lower(email) = $1', [u.email]);
    if (rowCount) continue;
    await ctx.db.query(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (lower(email)) DO NOTHING`,
      [u.name, u.email, await hash(SEED_PASSWORD), u.role],
    );
  }
}

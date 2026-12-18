import crypto from 'node:crypto';
import { hash, verify } from './password.js';

// code: 'invalid_request' (dados inválidos) | 'email_taken' (e-mail repetido, F01-A1)
export class AccountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AccountError';
    this.code = code;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SID_RE = /^[0-9a-f]{64}$/;
export const MIN_PASSWORD = 6;
const USER_COLUMNS = 'id, name, email, role';

const text = (v) => (typeof v === 'string' ? v : '');
export const normalizeEmail = (v) => text(v).trim().toLowerCase();

function validate({ name, email, password }) {
  const n = text(name).trim();
  const e = normalizeEmail(email);
  const p = text(password);
  if (!n || n.length > 120) throw new AccountError('invalid_request', 'Informe o nome (até 120 caracteres).');
  if (!EMAIL_RE.test(e) || e.length > 254) throw new AccountError('invalid_request', 'Informe um e-mail válido.');
  if (p.length < MIN_PASSWORD || p.length > 200) {
    throw new AccountError('invalid_request', `A senha deve ter de ${MIN_PASSWORD} a 200 caracteres.`);
  }
  return { name: n, email: e, password: p };
}

export function createAccountsService(ctx) {
  const { db, config } = ctx;
  const perRequest = new WeakMap(); // request -> Promise<user|null>
  let dummyHash; // para igualar o tempo de login quando o e-mail não existe

  async function insertUser({ name, email, password, role }) {
    const passwordHash = await hash(password);
    try {
      const { rows } = await db.query(
        `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING ${USER_COLUMNS}`,
        [name, email, passwordHash, role],
      );
      return rows[0];
    } catch (err) {
      if (err.code === '23505') throw new AccountError('email_taken', 'Já existe uma conta com este e-mail.');
      throw err;
    }
  }

  // R13: o único caminho de cadastro cria participante; o papel nunca vem do chamador.
  async function createParticipant(input) {
    return insertUser({ ...validate(input ?? {}), role: 'participant' });
  }

  async function findById(id) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { rows } = await db.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  // Devolve o usuário (sem o hash) ou null. Mesmo custo de scrypt quando o e-mail não existe.
  async function authenticate({ email, password }) {
    const { rows } = await db.query('SELECT id, name, email, role, password_hash FROM users WHERE lower(email) = $1', [
      normalizeEmail(email),
    ]);
    const row = rows[0];
    if (!row) {
      dummyHash ??= await hash('catraca-dummy-password');
      await verify(text(password), dummyHash);
      return null;
    }
    if (!(await verify(text(password), row.password_hash))) return null;
    const { password_hash: _ignored, ...user } = row;
    return user;
  }

  async function createSession(userId) {
    const id = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000);
    await db.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [id, userId, expiresAt]);
    return { id, expiresAt };
  }

  async function destroySession(sid) {
    if (typeof sid !== 'string' || !SID_RE.test(sid)) return;
    await db.query('DELETE FROM sessions WHERE id = $1', [sid]);
  }

  async function userFromSid(sid) {
    if (typeof sid !== 'string' || !SID_RE.test(sid)) return null;
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 AND s.expires_at > now()`,
      [sid],
    );
    return rows[0] ?? null;
  }

  // Usuário da sessão do cookie `sid`, ou null (visitante). Uma consulta por requisição.
  function currentUser(request) {
    let p = perRequest.get(request);
    if (!p) {
      p = userFromSid(request.cookies?.sid);
      perRequest.set(request, p);
    }
    return p;
  }

  return {
    createParticipant,
    findById,
    authenticate,
    createSession,
    destroySession,
    currentUser,
    // preHandler: visitante → 302 /login; papel errado → 403 "Acesso negado" (R13).
    requireRole(role) {
      return async function requireRolePreHandler(request, reply) {
        const user = await currentUser(request);
        if (!user) return reply.redirect('/login', 302);
        if (user.role !== role) {
          return reply
            .code(403)
            .type('text/html; charset=utf-8')
            .send(
              ctx.ui.layout({
                title: 'Acesso negado',
                user,
                body: '<h1 data-testid="access-denied">Acesso negado</h1><p>Você não tem permissão para acessar esta página.</p>',
              }),
            );
        }
        request.user = user;
      };
    },
  };
}

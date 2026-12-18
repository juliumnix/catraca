import { escapeHtml } from './layout.js';
import { AccountError } from './service.js';

const HTML = 'text/html; charset=utf-8';
const str = (v) => (typeof v === 'string' ? v : '');

function errorBlock(message) {
  return message ? `<p role="alert" data-testid="form-error">${escapeHtml(message)}</p>` : '';
}

function registerPage({ error = '', values = {} } = {}) {
  return `<h1>Cadastrar</h1>
${errorBlock(error)}
<form method="post" action="/register" data-testid="register-form">
  <label>Nome <input type="text" name="name" value="${escapeHtml(values.name ?? '')}" required></label>
  <label>E-mail <input type="email" name="email" value="${escapeHtml(values.email ?? '')}" required></label>
  <label>Senha <input type="password" name="password" required></label>
  <button type="submit" data-testid="register-submit">Cadastrar</button>
</form>
<p>Já tem conta? <a href="/login">Entrar</a></p>`;
}

function loginPage({ error = '', values = {} } = {}) {
  return `<h1>Entrar</h1>
${errorBlock(error)}
<form method="post" action="/login" data-testid="login-form">
  <label>E-mail <input type="email" name="email" value="${escapeHtml(values.email ?? '')}" required></label>
  <label>Senha <input type="password" name="password" required></label>
  <button type="submit" data-testid="login-submit">Entrar</button>
</form>
<p>Não tem conta? <a href="/register">Cadastrar</a></p>`;
}

export function registerRoutes(app, ctx) {
  const accounts = ctx.services.accounts;
  const page = (reply, code, title, user, body) => reply.code(code).type(HTML).send(ctx.ui.layout({ title, user, body }));

  async function startSession(reply, user) {
    const session = await accounts.createSession(user.id);
    reply.setCookie('sid', session.id, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      expires: session.expiresAt,
    });
  }

  app.get('/register', async (request, reply) => page(reply, 200, 'Cadastrar', await accounts.currentUser(request), registerPage()));

  app.post('/register', async (request, reply) => {
    const body = request.body ?? {};
    // O campo `role` (se vier) é ignorado: o cadastro só cria participante (F01-A5, R13).
    const values = { name: str(body.name), email: str(body.email) };
    try {
      const user = await accounts.createParticipant({ ...values, password: str(body.password) });
      await startSession(reply, user);
      return reply.redirect('/', 302);
    } catch (err) {
      if (!(err instanceof AccountError)) throw err;
      const code = err.code === 'email_taken' ? 409 : 422;
      return page(reply, code, 'Cadastrar', null, registerPage({ error: err.message, values }));
    }
  });

  app.get('/login', async (request, reply) => page(reply, 200, 'Entrar', await accounts.currentUser(request), loginPage()));

  app.post('/login', async (request, reply) => {
    const body = request.body ?? {};
    const user = await accounts.authenticate({ email: str(body.email), password: str(body.password) });
    if (!user) {
      return page(reply, 401, 'Entrar', null, loginPage({ error: 'E-mail ou senha inválidos.', values: { email: str(body.email) } }));
    }
    await startSession(reply, user);
    return reply.redirect(user.role === 'organizer' ? '/organizer' : '/', 302);
  });

  app.post('/logout', async (request, reply) => {
    await accounts.destroySession(request.cookies?.sid);
    reply.clearCookie('sid', { path: '/' });
    return reply.redirect('/login', 302);
  });

  app.get('/me', async (request, reply) => {
    const user = await accounts.currentUser(request);
    if (!user) return reply.redirect('/login', 302);
    return { id: user.id, name: user.name, email: user.email, role: user.role };
  });
}

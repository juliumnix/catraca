import { EventError } from './service.js';
import { formatDateTime, formatInput, formatMoney } from './validate.js';

const HTML = 'text/html; charset=utf-8';
const str = (v) => (typeof v === 'string' ? v : undefined);

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STATUS_LABEL = { draft: 'Rascunho', published: 'Publicado', cancelled: 'Cancelado' };

function errorBlock(errors) {
  if (!errors?.length) return '';
  const items = errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('');
  return `<div role="alert" data-testid="form-error"><ul>${items}</ul></div>`;
}

// `values`: o que o formulário mostra (strings já no formato dos campos).
function eventForm({ action, submitLabel, testid, values }) {
  return `<form method="post" action="${escapeHtml(action)}" data-testid="${testid}">
  <label>Nome <input type="text" name="name" value="${escapeHtml(values.name)}" maxlength="120" required></label>
  <label>Início <input type="datetime-local" name="startsAt" value="${escapeHtml(values.startsAt)}" required></label>
  <label>Local <input type="text" name="location" value="${escapeHtml(values.location)}" maxlength="200" required></label>
  <label>Lotação <input type="number" name="capacity" min="1" step="1" value="${escapeHtml(values.capacity)}" required></label>
  <label>Preço (R$) <input type="text" name="price" inputmode="decimal" value="${escapeHtml(values.price)}" placeholder="100,00" required></label>
  <button type="submit" data-testid="event-submit">${escapeHtml(submitLabel)}</button>
</form>`;
}

// Valores brutos vindos do formulário (para reexibir depois de um erro 422).
const bodyValues = (b) => ({
  name: str(b.name) ?? '',
  startsAt: str(b.startsAt) ?? '',
  location: str(b.location) ?? '',
  capacity: str(b.capacity) ?? '',
  price: str(b.price) ?? '',
});

const eventValues = (e) => ({
  name: e.name,
  startsAt: formatInput(e.startsAt),
  location: e.location,
  capacity: String(e.capacity),
  price: (e.priceCents / 100).toFixed(2).replace('.', ','),
});

export function registerRoutes(app, ctx) {
  const events = ctx.services.events;
  const layout = (args) => ctx.ui.layout(args); // lido em tempo de requisição (F01 pode trocar o layout)

  // R13: o serviço accounts é lido na requisição, nunca aqui em register.
  const guard = async (request, reply) => ctx.services.accounts.requireRole('organizer')(request, reply);

  const page = (reply, code, title, user, body) => reply.code(code).type(HTML).send(layout({ title, user, body }));
  const notFound = (reply, user) =>
    page(reply, 404, 'Não encontrado', user, '<h1 data-testid="not-found">Evento não encontrado</h1><p><a href="/organizer">Voltar</a></p>');

  // ---------- lista ----------
  app.get('/organizer', { preHandler: guard }, async (request, reply) => {
    const list = await events.listByOrganizer(request.user.id);
    const rows = list
      .map(
        (e) => `<tr data-testid="event-row" data-event-id="${escapeHtml(e.id)}" data-status="${escapeHtml(e.status)}">
  <td><a href="/organizer/events/${escapeHtml(e.id)}" data-testid="event-link">${escapeHtml(e.name)}</a></td>
  <td>${escapeHtml(formatDateTime(e.startsAt))}</td>
  <td>${escapeHtml(e.location)}</td>
  <td>${e.capacity}</td>
  <td>${escapeHtml(formatMoney(e.priceCents))}</td>
  <td data-testid="event-status">${escapeHtml(STATUS_LABEL[e.status] ?? e.status)}</td>
</tr>`,
      )
      .join('\n');
    const table = list.length
      ? `<table data-testid="event-list"><thead><tr><th>Nome</th><th>Início</th><th>Local</th><th>Lotação</th><th>Preço</th><th>Status</th></tr></thead><tbody>
${rows}
</tbody></table>`
      : '<p data-testid="empty-list">Você ainda não tem eventos.</p>';
    return page(
      reply,
      200,
      'Meus eventos',
      request.user,
      `<h1>Meus eventos</h1>
<p><a href="/organizer/events/new" data-testid="new-event-link">Novo evento</a></p>
${table}`,
    );
  });

  // ---------- criação ----------
  const newPage = (reply, code, user, { errors = [], values = {} } = {}) =>
    page(
      reply,
      code,
      'Novo evento',
      user,
      `<h1>Novo evento</h1>
${errorBlock(errors)}
${eventForm({
  action: '/organizer/events',
  submitLabel: 'Criar evento',
  testid: 'create-form',
  values: { name: '', startsAt: '', location: '', capacity: '', price: '', ...values },
})}
<p><a href="/organizer">Voltar</a></p>`,
    );

  app.get('/organizer/events/new', { preHandler: guard }, async (request, reply) => newPage(reply, 200, request.user));

  app.post('/organizer/events', { preHandler: guard }, async (request, reply) => {
    const body = request.body ?? {};
    try {
      const event = await events.create(request.user.id, {
        name: str(body.name) ?? '',
        startsAt: str(body.startsAt) ?? '',
        location: str(body.location) ?? '',
        capacity: str(body.capacity) ?? '',
        price: str(body.price) ?? '',
      });
      return reply.redirect(`/organizer/events/${event.id}`, 302);
    } catch (err) {
      if (!(err instanceof EventError)) throw err;
      return newPage(reply, 422, request.user, { errors: err.errors, values: bodyValues(body) });
    }
  });

  // ---------- gestão (R04) ----------
  async function managementPage(request, reply, event, { code = 200, errors = [], values, notice = '' } = {}) {
    const user = request.user;
    const editable = event.status !== 'cancelled';
    const sections = [];
    // Seções de outros módulos (F06 painel/check-in, F07 cancelamento), lidas na requisição, na ordem de registro.
    for (const section of ctx.ui.managementSections) {
      try {
        sections.push(await section({ event, user, request }));
      } catch (err) {
        request.log.error({ err }, 'seção da página de gestão falhou');
        sections.push('<section data-testid="section-error"><p>Esta seção está indisponível no momento.</p></section>');
      }
    }
    const body = `<h1 data-testid="event-name">${escapeHtml(event.name)}</h1>
${notice}
<section data-testid="event-details">
  <p>Status: <strong data-testid="event-status" data-status="${escapeHtml(event.status)}">${escapeHtml(STATUS_LABEL[event.status] ?? event.status)}</strong></p>
  <p>Início: <span data-testid="event-starts-at">${escapeHtml(formatDateTime(event.startsAt))}</span></p>
  <p>Local: <span data-testid="event-location">${escapeHtml(event.location)}</span></p>
  <p>Lotação: <span data-testid="event-capacity">${event.capacity}</span></p>
  <p>Preço: <span data-testid="event-price">${escapeHtml(formatMoney(event.priceCents))}</span></p>
</section>
${
  event.status === 'draft'
    ? `<form method="post" action="/organizer/events/${escapeHtml(event.id)}/publish" data-testid="publish-form"><button type="submit" data-testid="publish-submit">Publicar</button></form>`
    : ''
}
<section data-testid="edit-section">
  <h2>Editar evento</h2>
  ${errorBlock(errors)}
  ${
    editable
      ? eventForm({
          action: `/organizer/events/${event.id}/edit`,
          submitLabel: 'Salvar',
          testid: 'edit-form',
          values: values ?? eventValues(event),
        })
      : '<p data-testid="edit-blocked">Evento cancelado não pode ser editado.</p>'
  }
</section>
${sections.join('\n')}
<p><a href="/organizer">Meus eventos</a></p>`;
    return page(reply, code, event.name, user, body);
  }

  // Devolve o evento do dono ou responde 404 sem nenhum dado dele (R13).
  async function ownedOr404(request, reply) {
    const event = await events.getOwned(request.params.id, request.user.id);
    if (!event) {
      await notFound(reply, request.user);
      return null;
    }
    return event;
  }

  app.get('/organizer/events/:id', { preHandler: guard }, async (request, reply) => {
    const event = await ownedOr404(request, reply);
    if (!event) return reply;
    return managementPage(request, reply, event);
  });

  app.post('/organizer/events/:id/edit', { preHandler: guard }, async (request, reply) => {
    const event = await ownedOr404(request, reply);
    if (!event) return reply;
    const b = request.body ?? {};
    try {
      await events.update(event.id, request.user.id, {
        name: str(b.name),
        startsAt: str(b.startsAt),
        location: str(b.location),
        capacity: str(b.capacity),
        price: str(b.price),
      });
      return reply.redirect(`/organizer/events/${event.id}`, 302);
    } catch (err) {
      if (!(err instanceof EventError)) throw err;
      if (err.code === 'not_found') return notFound(reply, request.user);
      const fresh = (await events.getOwned(event.id, request.user.id)) ?? event;
      if (err.code === 'cancelled') {
        return managementPage(request, reply, fresh, { code: 409, errors: [err.message] });
      }
      // Reexibe o que o organizador digitou; campos não enviados mostram o valor atual.
      const typed = { ...eventValues(fresh), ...Object.fromEntries(Object.entries(bodyValues(b)).filter(([k]) => str(b[k]) !== undefined)) };
      return managementPage(request, reply, fresh, { code: 422, errors: err.errors, values: typed });
    }
  });

  app.post('/organizer/events/:id/publish', { preHandler: guard }, async (request, reply) => {
    const event = await ownedOr404(request, reply);
    if (!event) return reply;
    try {
      await events.publish(event.id, request.user.id);
      return reply.redirect(`/organizer/events/${event.id}`, 302);
    } catch (err) {
      if (!(err instanceof EventError)) throw err;
      if (err.code === 'not_found') return notFound(reply, request.user);
      const fresh = (await events.getOwned(event.id, request.user.id)) ?? event;
      return managementPage(request, reply, fresh, { code: 409, errors: [err.message] });
    }
  });
}

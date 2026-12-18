import { PurchaseError } from './purchases.js';

const HTML = 'text/html; charset=utf-8';
const str = (v) => (typeof v === 'string' ? v : undefined);

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Horário de Brasília (UTC−3), como o F02 mostra: 20/01/2027 21:00.
const pad = (n) => String(n).padStart(2, '0');
function formatDateTime(date) {
  const d = new Date(new Date(date).getTime() - 3 * 3_600_000);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// 35000 → "R$ 350,00"; 123456 → "R$ 1.234,56".
function formatMoney(cents) {
  const n = Number(cents);
  const reais = Math.trunc(n / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reais},${pad(Math.abs(n) % 100)}`;
}

const STATUS_LABEL = { pending: 'Pendente', confirmed: 'Confirmado', declined: 'Recusado', cancelled: 'Cancelado', refunded: 'Estornado' };

const errorBlock = (message) =>
  message ? `<div role="alert" data-testid="form-error"><ul><li>${escapeHtml(message)}</li></ul></div>` : '';

export function registerRoutes(app, ctx) {
  const layout = (args) => ctx.ui.layout(args); // lido na requisição: o F01 troca o layout
  // Serviços de outros módulos são lidos aqui, em tempo de requisição, nunca em register.
  const accounts = () => ctx.services.accounts;
  const events = () => ctx.services.events;
  const seats = () => ctx.services.seats;
  const purchases = () => ctx.services.purchases;
  const participantOnly = async (request, reply) => accounts().requireRole('participant')(request, reply);

  const page = (reply, code, title, user, body) => reply.code(code).type(HTML).send(layout({ title, user, body }));
  const notFound = (reply, user) =>
    page(reply, 404, 'Evento não encontrado', user, '<h1 data-testid="not-found">Evento não encontrado</h1><p><a href="/">Voltar à vitrine</a></p>');

  // Mostra o formulário de compra, ou `Ingressos esgotados` no lugar dele (R07).
  function purchaseBlock(event, available) {
    if (available <= 0) return '<p data-testid="sold-out" role="status">Ingressos esgotados</p>';
    return `<form method="post" action="/events/${escapeHtml(event.id)}/buy" data-testid="buy-form" autocomplete="off">
  <label>Número do cartão <input type="text" name="cardNumber" inputmode="numeric" autocomplete="off" data-testid="card-input" required></label>
  <button type="submit" data-testid="buy-submit">Comprar</button>
</form>`;
  }

  const availabilityLine = (available) =>
    available > 0
      ? `<p data-testid="event-available" data-available="${available}">Vagas disponíveis: ${available}</p>`
      : '<p data-testid="event-available" data-available="0">Ingressos esgotados</p>';

  // ---------- vitrine ----------
  app.get('/', async (request, reply) => {
    const user = await accounts().currentUser(request);
    const list = await events().listPublished(); // R02: só publicados e não cancelados
    const cards = [];
    for (const e of list) {
      const available = await seats().available(e.id);
      cards.push(`<article data-testid="event-card" data-event-id="${escapeHtml(e.id)}" data-available="${available}">
  <h2><a href="/events/${escapeHtml(e.id)}" data-testid="event-link">${escapeHtml(e.name)}</a></h2>
  <p>Início: <span data-testid="event-starts-at">${escapeHtml(formatDateTime(e.startsAt))}</span></p>
  <p>Local: <span data-testid="event-location">${escapeHtml(e.location)}</span></p>
  <p>Preço: <span data-testid="event-price">${escapeHtml(formatMoney(e.priceCents))}</span></p>
  ${availabilityLine(available)}
  ${available > 0 ? `<p><a href="/events/${escapeHtml(e.id)}" data-testid="event-buy-link">Comprar ingresso</a></p>` : ''}
</article>`);
    }
    const body = `<h1>Eventos</h1>
${cards.length ? cards.join('\n') : '<p data-testid="empty-list">Nenhum evento disponível no momento.</p>'}`;
    return page(reply, 200, 'Eventos', user, body);
  });

  // ---------- detalhe e compra ----------
  async function detailPage(reply, user, event, { code = 200, error = '' } = {}) {
    const available = await seats().available(event.id);
    const body = `<h1 data-testid="event-name">${escapeHtml(event.name)}</h1>
<section data-testid="event-details" data-event-id="${escapeHtml(event.id)}">
  <p>Início: <span data-testid="event-starts-at">${escapeHtml(formatDateTime(event.startsAt))}</span></p>
  <p>Local: <span data-testid="event-location">${escapeHtml(event.location)}</span></p>
  <p>Preço: <span data-testid="event-price">${escapeHtml(formatMoney(event.priceCents))}</span></p>
  ${availabilityLine(available)}
</section>
${errorBlock(error)}
${purchaseBlock(event, available)}
<p><a href="/">Voltar à vitrine</a></p>`;
    return page(reply, code, event.name, user, body);
  }

  // Evento visível ao público: publicado (não cancelado). Rascunho, cancelado e inexistente → null.
  async function visibleEvent(id) {
    const event = await events().get(id);
    return event && event.status === 'published' ? event : null;
  }

  app.get('/events/:id', async (request, reply) => {
    const user = await accounts().currentUser(request);
    const event = await visibleEvent(request.params.id);
    if (!event) return notFound(reply, user);
    return detailPage(reply, user, event);
  });

  app.post('/events/:id/buy', { preHandler: participantOnly }, async (request, reply) => {
    const user = request.user;
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const eventId = request.params.id;
    try {
      await purchases().purchase({
        eventId,
        channel: 'storefront',
        buyerUserId: user.id,
        buyerEmail: user.email,
        cardNumber: str(body.cardNumber) ?? '',
      });
      return reply.redirect('/my/tickets', 302);
    } catch (err) {
      if (!(err instanceof PurchaseError)) throw err;
      const event = await visibleEvent(eventId); // o número do cartão nunca é devolvido na página
      if (err.code === 'event_not_available' || (!event && err.code !== 'invalid_request')) return notFound(reply, user);
      if (!event) {
        return page(reply, 422, 'Compra inválida', user, `<h1>Compra inválida</h1>${errorBlock(err.message)}<p><a href="/">Voltar à vitrine</a></p>`);
      }
      if (err.code === 'sold_out') return detailPage(reply, user, event, { code: 409 });
      return detailPage(reply, user, event, { code: 422, error: err.message });
    }
  });

  // ---------- meus ingressos (R09) ----------
  app.get('/my/tickets', { preHandler: participantOnly }, async (request, reply) => {
    const user = request.user;
    const list = await purchases().listByBuyer(user.id);
    const rows = list
      .map(
        (t) => `<tr data-testid="ticket-row" data-status="${escapeHtml(t.status)}" data-ticket-id="${escapeHtml(t.id)}" data-event-id="${escapeHtml(t.eventId)}">
  <td data-testid="ticket-event">${escapeHtml(t.eventName)}</td>
  <td>${escapeHtml(formatDateTime(t.eventStartsAt))}</td>
  <td data-testid="ticket-status">${escapeHtml(STATUS_LABEL[t.status] ?? t.status)}</td>
  <td data-testid="ticket-code">${escapeHtml(t.code)}</td>
</tr>`,
      )
      .join('\n');
    const table = list.length
      ? `<table data-testid="ticket-list"><thead><tr><th>Evento</th><th>Início</th><th>Status</th><th>Código</th></tr></thead><tbody>
${rows}
</tbody></table>`
      : '<p data-testid="empty-list">Você ainda não comprou ingressos.</p>';
    return page(reply, 200, 'Meus ingressos', user, `<h1>Meus ingressos</h1>\n${table}`);
  });
}

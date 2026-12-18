import crypto from 'node:crypto';
import { cancelEvent, CancelError } from './cancel.js';

export const name = 'cancellation';

const FLASH_HEADER = 'x-cancel-flash';

// Seção "Cancelar evento" (só para evento publicado) e POST /organizer/events/:id/cancel. ctx.services.* e ctx.ui.layout
// são lidos em tempo de requisição, nunca aqui.
export function register(app, ctx) {
  const esc = (s) => ctx.ui.escapeHtml(s);
  // Mensagem do cancelamento recusado (409): o POST re-renderiza a gestão do F02 por dentro (app.inject) com um nonce de uso
  // único; só o nonce que está neste mapa mostra mensagem, então nada vindo de fora forja uma.
  const flashes = new Map();

  ctx.services.cancellation = { cancelEvent: (eventId, organizerId) => cancelEvent(ctx, eventId, organizerId) };

  ctx.ui.managementSections.push(async ({ event, request }) => {
    const flash = flashes.get(request?.headers?.[FLASH_HEADER]);
    const message = flash?.eventId === event.id ? `<p role="alert" data-testid="cancel-message">${esc(flash.message)}</p>` : '';
    // Rascunho ainda não vende; cancelado é irreversível (R11): sem botão. Só a mensagem de um 409, se houver.
    if (event.status !== 'published') return message ? `<section data-testid="cancel-section">${message}</section>` : '';
    return `<section data-testid="cancel-section" aria-labelledby="cancel-title">
  <h2 id="cancel-title">Cancelar evento</h2>
  ${message}
  <p data-testid="cancel-warning"><strong>Atenção:</strong> o cancelamento é irreversível. O evento sai da vitrine e da API de parceiros, não vende mais e não pode ser editado nem publicado de novo. Os ingressos confirmados serão estornados e os pendentes, cancelados.</p>
  <form method="post" action="/organizer/events/${esc(event.id)}/cancel" data-testid="cancel-form" onsubmit="return confirm('Cancelar este evento? Esta ação é irreversível: ingressos confirmados serão estornados e os pendentes, cancelados.')">
    <button type="submit" data-testid="cancel-submit">Cancelar evento</button>
  </form>
</section>`;
  });

  const guard = async (request, reply) => ctx.services.accounts.requireRole('organizer')(request, reply);
  const render = (url, request, extra = {}) =>
    app.inject({ method: 'GET', url, headers: { cookie: request.headers.cookie ?? '', ...extra } });
  const send = (reply, res, code = res.statusCode) =>
    reply.code(code).type(res.headers['content-type'] ?? 'text/html; charset=utf-8').send(res.body);

  app.post('/organizer/events/:id/cancel', { preHandler: guard }, async (request, reply) => {
    const id = request.params.id;
    // R13: evento de outro organizador ou inexistente → 404 da própria gestão do F02, sem dados do evento.
    const owned = await ctx.services.events.getOwned(id, request.user.id);
    if (!owned) return send(reply, await render(`/organizer/events/${encodeURIComponent(id)}`, request), 404);

    try {
      await cancelEvent(ctx, owned.id, request.user.id);
      return reply.redirect(`/organizer/events/${owned.id}`, 302);
    } catch (err) {
      if (!(err instanceof CancelError)) throw err;
      const url = `/organizer/events/${encodeURIComponent(owned.id)}`;
      if (err.code === 'not_found') return send(reply, await render(url, request), 404);
      // Rascunho ou já cancelado: nada muda; 409 mostrando a gestão com o motivo.
      const nonce = crypto.randomBytes(16).toString('hex');
      flashes.set(nonce, { eventId: owned.id, message: err.message });
      try {
        return send(reply, await render(url, request, { [FLASH_HEADER]: nonce }), 409);
      } finally {
        flashes.delete(nonce);
      }
    }
  });
}

export default { name, register };

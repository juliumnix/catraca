import crypto from 'node:crypto';
import { checkIn } from './checkin.js';
import { dashboard } from './dashboard.js';
import { checkinHtml, dashboardHtml } from './views.js';

export const name = 'checkin';

const FLASH_HEADER = 'x-checkin-flash';

// Painel e check-in entram na página de gestão do F02 por ctx.ui.managementSections. ctx.services.* (accounts, events, seats)
// é lido em tempo de requisição, nunca aqui. O F06 não cria rota de página: só POST /organizer/events/:id/checkin.
export function register(app, ctx) {
  // Resultado do check-in em curso. O POST re-renderiza a página de gestão do F02 por dentro (app.inject) e passa um nonce
  // aleatório de uso único no cabeçalho; só o nonce que está neste mapa mostra mensagem, então nada vindo de fora forja uma.
  const flashes = new Map();

  ctx.ui.managementSections.push(async ({ event }) => dashboardHtml(await dashboard(ctx, event.id)));
  ctx.ui.managementSections.push(async ({ event, request }) => {
    const flash = flashes.get(request?.headers?.[FLASH_HEADER]);
    return checkinHtml(event, flash?.eventId === event.id ? flash.result : undefined);
  });

  const guard = async (request, reply) => ctx.services.accounts.requireRole('organizer')(request, reply);
  const render = (url, request, extra = {}) =>
    app.inject({ method: 'GET', url, headers: { cookie: request.headers.cookie ?? '', ...extra } });
  const send = (reply, res, code = res.statusCode) =>
    reply.code(code).type(res.headers['content-type'] ?? 'text/html; charset=utf-8').send(res.body);

  app.post('/organizer/events/:id/checkin', { preHandler: guard }, async (request, reply) => {
    // R13: só o dono; evento inexistente ou de outro organizador → 404 (a página de gestão devolve o 404 sem dados do evento).
    const event = await ctx.services.events.getOwned(request.params.id, request.user.id);
    if (!event) return send(reply, await render(`/organizer/events/${encodeURIComponent(request.params.id)}`, request), 404);

    const result = await checkIn(ctx, event.id, request.body?.code);

    // R04/R10: a mensagem aparece na própria página de gestão re-renderizada (200).
    const nonce = crypto.randomBytes(16).toString('hex');
    flashes.set(nonce, { eventId: event.id, result });
    try {
      return send(reply, await render(`/organizer/events/${event.id}`, request, { [FLASH_HEADER]: nonce }));
    } finally {
      flashes.delete(nonce);
    }
  });
}

export default { name, register };
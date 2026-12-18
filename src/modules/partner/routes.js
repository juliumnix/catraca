// Fuso único do produto: Brasília (UTC−3), o mesmo que o F02 usa ao ler e mostrar datas.
const BR_OFFSET_MS = -3 * 3_600_000;
const pad = (n) => String(n).padStart(2, '0');

// ISO 8601 com deslocamento, ex.: 2026-12-05T21:00:00-03:00 (F05-A1).
export function toIsoWithOffset(date) {
  const d = new Date(new Date(date).getTime() + BR_OFFSET_MS);
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-03:00`
  );
}

// Erro de compra → resposta HTTP. A ordem das checagens é a do serviço purchases.purchase (F05-A3, R07):
// corpo inválido (422) → evento indisponível (404) → sem vaga (409).
const PURCHASE_ERRORS = {
  invalid_request: 422,
  event_not_available: 404,
  sold_out: 409,
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function registerRoutes(scope, ctx) {
  // Serviços de outros módulos são lidos aqui, em tempo de requisição, nunca em register.
  const events = () => ctx.services.events;
  const seats = () => ctx.services.seats;
  const purchases = () => ctx.services.purchases;

  // Corpo ausente, malformado, de tipo desconhecido ou grande demais: o Fastify falha no parser (FST_ERR_CTP_* ou outro
  // erro 4xx do parser) antes do handler. Para o parceiro isso é sempre um corpo inválido → 422 invalid_request (F05-A3). A 401 já saiu
  // no onRequest, antes do parser. Qualquer outro erro vira 500 sem vazar detalhes.
  scope.setErrorHandler((err, request, reply) => {
    const clientError = Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 500;
    if (clientError || (typeof err.code === 'string' && err.code.startsWith('FST_ERR_CTP_'))) {
      return reply.code(422).send({ error: 'invalid_request' });
    }
    request.log.error({ err }, 'erro na API de parceiros');
    return reply.code(500).send({ error: 'internal_error' });
  });

  // F05-A4 / R02 / R05: só publicados e não cancelados (events.listPublished), com as vagas disponíveis de R05.
  scope.get('/events', async () => {
    const list = await events().listPublished();
    return Promise.all(
      list.map(async (e) => ({
        id: e.id,
        name: e.name,
        startsAt: toIsoWithOffset(e.startsAt),
        priceCents: e.priceCents,
        availableSeats: await seats().available(e.id),
      })),
    );
  });

  // F05-A3, F05-A6 / R06, R07: a MESMA compra da vitrine (purchases.purchase), com canal 'partner'. É ela que valida
  // (e-mail, cartão de 16 dígitos), checa publicado/não cancelado e conta vagas sob a trava da linha do evento (FOR UPDATE).
  // Nada de contar vaga aqui. O cartão só passa adiante: não é gravado nem logado.
  scope.post('/events/:eventId/purchases', async (request, reply) => {
    const body = request.body;
    if (!isPlainObject(body)) return reply.code(422).send({ error: 'invalid_request' });
    try {
      const { ticket } = await purchases().purchase({
        eventId: request.params.eventId,
        channel: 'partner',
        buyerEmail: body.buyerEmail,
        cardNumber: body.cardNumber,
      });
      return reply.code(202).send({ ticketId: ticket.id, code: ticket.code, status: 'pending' });
    } catch (err) {
      const status = err?.name === 'PurchaseError' ? PURCHASE_ERRORS[err.code] : undefined;
      if (!status) throw err;
      return reply.code(status).send({ error: err.code });
    }
  });

  // F05-A5: ingresso de qualquer canal. `checkedIn` vem de purchases.getTicket (coluna tickets.checked_in, criada pelo F03
  // com default false; o F06 é quem a marca). Sem a informação, vale false.
  scope.get('/tickets/:ticketId', async (request, reply) => {
    const ticket = await purchases().getTicket(request.params.ticketId);
    if (!ticket) return reply.code(404).send({ error: 'ticket_not_found' });
    return {
      ticketId: ticket.id,
      code: ticket.code,
      eventId: ticket.eventId,
      status: ticket.status,
      checkedIn: ticket.checkedIn === true,
    };
  });
}

import { newCode, newTicketId, TICKET_ID_RE } from './codes.js';
import { createSeatsService } from './seats.js';

// code: 'invalid_request' (e-mail, cartão ou canal inválidos) | 'event_not_available' (inexistente, rascunho ou cancelado, R02)
//     | 'sold_out' (sem vaga, R07). A ordem de checagem é esta mesma, a do contrato da API de parceiros.
export class PurchaseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PurchaseError';
    this.code = code;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CARD_RE = /^[0-9]{16}$/;
const EVENT_ID_RE = /^evt_[0-9a-z]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNELS = new Set(['storefront', 'partner']);
const OUTCOME_STATUS = { approved: 'confirmed', declined: 'declined' };

// O serviço devolve camelCase e, como o F02, os mesmos campos em snake_case (colunas da tabela).
function toTicket(r) {
  if (!r) return null;
  return {
    id: r.id,
    eventId: r.event_id,
    code: r.code,
    buyerUserId: r.buyer_user_id,
    buyerEmail: r.buyer_email,
    channel: r.channel,
    status: r.status,
    priceCents: r.price_cents,
    checkedIn: r.checked_in,
    createdAt: r.created_at,
    event_id: r.event_id,
    buyer_user_id: r.buyer_user_id,
    buyer_email: r.buyer_email,
    price_cents: r.price_cents,
    checked_in: r.checked_in,
    created_at: r.created_at,
  };
}

// Valida ANTES de tocar o banco. O cartão só é conferido aqui e repassado ao hook: nunca é gravado nem logado.
function validate({ channel, buyerUserId, buyerEmail, cardNumber }) {
  if (typeof buyerEmail !== 'string') throw new PurchaseError('invalid_request', 'Informe um e-mail válido.');
  const email = buyerEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new PurchaseError('invalid_request', 'Informe um e-mail válido.');
  if (typeof cardNumber !== 'string' || !CARD_RE.test(cardNumber)) {
    throw new PurchaseError('invalid_request', 'O número do cartão deve ter exatamente 16 dígitos.');
  }
  if (!CHANNELS.has(channel)) throw new PurchaseError('invalid_request', 'Canal de compra inválido.');
  if (buyerUserId != null && (typeof buyerUserId !== 'string' || !UUID_RE.test(buyerUserId))) {
    throw new PurchaseError('invalid_request', 'Comprador inválido.');
  }
  return { email, userId: buyerUserId ?? null };
}

export function createPurchasesService(ctx) {
  const { db } = ctx;
  const seats = createSeatsService(ctx);

  // purchase({eventId, channel, buyerUserId?, buyerEmail, cardNumber}) → { ticket } ou lança PurchaseError.
  // Usada pela vitrine (F03) e pela API de parceiros (F05).
  async function purchase(args) {
    const input = args ?? {};
    const { email, userId } = validate(input); // 1. nada de banco antes de validar
    const { eventId, channel, cardNumber } = input;
    if (typeof eventId !== 'string' || !EVENT_ID_RE.test(eventId)) {
      throw new PurchaseError('event_not_available', 'Evento indisponível.');
    }

    const ticket = await db.withTx(async (client) => {
      // 2. R07: a trava da linha do evento serializa as compras do mesmo evento; a contagem abaixo roda dentro dela.
      const { rows } = await client.query('SELECT id, capacity, price_cents, status FROM events WHERE id = $1 FOR UPDATE', [eventId]);
      const event = rows[0];
      // 3. R02: só publicado e não cancelado aceita compra.
      if (!event || event.status !== 'published') throw new PurchaseError('event_not_available', 'Evento indisponível.');
      // 4. R05/R07: ocupadas = pendentes + confirmados.
      if ((await seats.occupied(event.id, client)) >= event.capacity) throw new PurchaseError('sold_out', 'Ingressos esgotados.');
      // 5. R06/R09: nasce pendente, com o preço vigente (R03) e código único (retentativa em colisão, sem abortar a transação).
      for (let attempt = 0; attempt < 8; attempt++) {
        const { rows: inserted } = await client.query(
          `INSERT INTO tickets (id, event_id, code, buyer_user_id, buyer_email, channel, status, price_cents)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)
           ON CONFLICT DO NOTHING RETURNING *`,
          [newTicketId(), event.id, newCode(), userId, email, channel, event.price_cents],
        );
        if (inserted[0]) return toTicket(inserted[0]);
      }
      throw new Error('não foi possível gerar um código de ingresso único');
    });

    // 6. Só depois do COMMIT. Sem F04 o ingresso fica pendente. O erro de um assinante não derruba a compra.
    try {
      await ctx.hooks.emitTicketCreated({ ticket, cardNumber });
    } catch {
      // o núcleo já registra o erro de cada assinante; a compra está commitada e não volta atrás (nada é logado aqui: o cartão está em escopo)
    }
    return { ticket };
  }

  // R08: só age em ingresso pendente. approved → confirmed, declined → declined (a vaga volta porque declined não conta).
  // Devolve true se alterou. Idempotente: repetir ou chamar em ingresso não pendente não muda nada.
  async function settleTicket(ticketId, outcome) {
    const status = OUTCOME_STATUS[outcome];
    if (!status) throw new PurchaseError('invalid_request', "O resultado deve ser 'approved' ou 'declined'.");
    if (typeof ticketId !== 'string' || !TICKET_ID_RE.test(ticketId)) return false;
    const { rowCount } = await db.query("UPDATE tickets SET status = $2 WHERE id = $1 AND status = 'pending'", [ticketId, status]);
    return rowCount === 1;
  }

  async function getTicket(id) {
    if (typeof id !== 'string' || !TICKET_ID_RE.test(id)) return null;
    const { rows } = await db.query('SELECT * FROM tickets WHERE id = $1', [id]);
    return toTicket(rows[0]);
  }

  // Ingressos do participante com o evento, mais recentes primeiro (R09, "Meus ingressos").
  async function listByBuyer(userId) {
    if (typeof userId !== 'string' || !UUID_RE.test(userId)) return [];
    const { rows } = await db.query(
      `SELECT t.*, e.name AS event_name, e.starts_at AS event_starts_at, e.location AS event_location
       FROM tickets t JOIN events e ON e.id = t.event_id
       WHERE t.buyer_user_id = $1 ORDER BY t.created_at DESC, t.id`,
      [userId],
    );
    return rows.map((r) => ({ ...toTicket(r), eventName: r.event_name, eventStartsAt: r.event_starts_at, eventLocation: r.event_location }));
  }

  return { purchase, settleTicket, getTicket, listByBuyer, seats };
}

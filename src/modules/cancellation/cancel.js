// R11 (F07-A1, F07-A2, F07-A3): cancelamento irreversível de um evento publicado.
const EVENT_ID_RE = /^evt_[0-9a-z]{8}$/;

// code: 'not_found' (inexistente ou de outro organizador, R13) | 'not_published' (rascunho ou já cancelado; `status` diz qual)
export class CancelError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'CancelError';
    this.code = code;
    this.status = status;
  }
}

// cancelEvent(ctx, eventId, organizerId) → { event, refunded, cancelled }
//
// UMA transação:
//   1. SELECT … FROM events WHERE id = $1 FOR UPDATE: a mesma trava da compra (F03) e da edição (F02). Compra e cancelamento se
//      serializam: quem chega depois espera, e a compra que espera relê o evento já `cancelled` e é recusada (event_not_available).
//   2. só `published` cancela; rascunho e cancelado → 'not_published' (a rota responde 409 e nada muda).
//   3. UPDATE events … WHERE status = 'published'.
//   4. pendentes → `cancelled` e DEPOIS confirmados → `refunded`, cada um com UPDATE … WHERE status = '<esperado>'.
//      A ordem importa por causa da resposta tardia do gateway (settleTicket roda fora desta transação): se ela confirmar um
//      pendente entre os dois UPDATEs, o ingresso já está `confirmed` quando o UPDATE de estorno rodar (READ COMMITTED enxerga o
//      commit) e vira `refunded`. Na ordem inversa (estornar antes de cancelar), esse ingresso escaparia dos dois UPDATEs e
//      ficaria `confirmed` num evento cancelado. Ingressos declined/cancelled/refunded não são tocados; checked_in não muda.
export async function cancelEvent(ctx, eventId, organizerId) {
  if (typeof eventId !== 'string' || !EVENT_ID_RE.test(eventId) || typeof organizerId !== 'string') {
    throw new CancelError('not_found', 'Evento não encontrado.');
  }
  return ctx.db.withTx(async (client) => {
    const { rows } = await client.query('SELECT id, organizer_id, status FROM events WHERE id = $1 FOR UPDATE', [eventId]);
    const current = rows[0];
    if (!current || current.organizer_id !== organizerId) throw new CancelError('not_found', 'Evento não encontrado.');
    if (current.status !== 'published') {
      const message = current.status === 'cancelled' ? 'Este evento já foi cancelado.' : 'Só evento publicado pode ser cancelado.';
      throw new CancelError('not_published', message, current.status);
    }

    const { rows: updated } = await client.query(
      "UPDATE events SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'published' RETURNING id",
      [eventId],
    );
    if (!updated[0]) throw new CancelError('not_published', 'Este evento já foi cancelado.', 'cancelled');

    const cancelled = await client.query("UPDATE tickets SET status = 'cancelled' WHERE event_id = $1 AND status = 'pending'", [eventId]);
    const refunded = await client.query("UPDATE tickets SET status = 'refunded' WHERE event_id = $1 AND status = 'confirmed'", [eventId]);

    return { eventId, refunded: refunded.rowCount, cancelled: cancelled.rowCount };
  });
}

// R12: painel do evento, calculado a cada chamada (nenhum estado novo; tudo derivado de tickets e events).
// Conta todos os canais (vitrine e API de parceiros). Vagas disponíveis vêm de ctx.services.seats (R05), lido na chamada.
export async function dashboard(ctx, eventId) {
  const { rows } = await ctx.db.query(
    `SELECT count(*) FILTER (WHERE status = 'confirmed')::int                      AS confirmed,
            count(*) FILTER (WHERE status = 'pending')::int                        AS pending,
            count(*) FILTER (WHERE status = 'confirmed' AND checked_in)::int       AS checkins,
            count(*) FILTER (WHERE status = 'refunded')::int                       AS refunded,
            COALESCE(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0)::bigint AS revenue
       FROM tickets WHERE event_id = $1`,
    [eventId],
  );
  const r = rows[0];
  const available = Number(await ctx.services.seats.available(eventId));
  return {
    confirmed: r.confirmed,
    pending: r.pending,
    checkins: r.checkins,
    available,
    revenueCents: Number(r.revenue), // soma do preço vigente na compra (R03), não o preço atual do evento
    refunded: r.refunded,
  };
}

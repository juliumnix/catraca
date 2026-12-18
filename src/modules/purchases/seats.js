// R05: ocupadas = pendentes + confirmados; disponíveis = lotação − ocupadas; evento cancelado = 0.
// Ambos aceitam o client de uma transação (a compra e a edição de lotação do F02 contam dentro da transação que trava o evento).
export function createSeatsService(ctx) {
  const run = (client) => client ?? ctx.db;

  async function occupied(eventId, client) {
    const { rows } = await run(client).query(
      "SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')",
      [eventId],
    );
    return rows[0].n;
  }

  // Evento inexistente → 0. Nunca negativo.
  async function available(eventId, client) {
    const { rows } = await run(client).query(
      `SELECT CASE WHEN e.status = 'cancelled' THEN 0
                   ELSE GREATEST(e.capacity - (SELECT count(*) FROM tickets t
                                               WHERE t.event_id = e.id AND t.status IN ('pending', 'confirmed')), 0)
              END::int AS n
       FROM events e WHERE e.id = $1`,
      [eventId],
    );
    return rows[0]?.n ?? 0;
  }

  return { occupied, available };
}

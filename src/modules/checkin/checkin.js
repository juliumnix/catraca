// R10: as cinco situações, na ordem; a primeira verdadeira define a mensagem.
export const MESSAGES = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  released: 'Entrada liberada',
};

// Código comparado sem diferenciar maiúsculas e com trim. Não-texto vira '' (nunca casa).
export const normalizeCode = (code) => (typeof code === 'string' ? code.trim().toUpperCase() : '');

// checkIn(ctx, eventId, code) → { result: 'released'|'invalid'|'cancelled'|'notConfirmed'|'used', message }
// Uma transação: trava a linha do ingresso (FOR UPDATE) e marca com UPDATE … WHERE checked_in = false AND status = 'confirmed',
// de modo que dois check-ins simultâneos do mesmo código liberam só um. Ingresso de outro evento nunca é tocado e a resposta
// é a mesma de um código inexistente (não revela que o código existe em outro evento).
export async function checkIn(ctx, eventId, code) {
  const normalized = normalizeCode(code);
  const done = (result) => ({ result, message: MESSAGES[result] });
  if (!normalized) return done('invalid');

  return ctx.db.withTx(async (client) => {
    const found = await client.query('SELECT id, event_id FROM tickets WHERE code = $1', [normalized]);
    if (!found.rows[0] || found.rows[0].event_id !== eventId) return done('invalid');

    // Trava o ingresso e lê o estado já assentado (quem chegou depois espera o primeiro terminar).
    const { rows } = await client.query('SELECT id, status, checked_in FROM tickets WHERE id = $1 FOR UPDATE', [found.rows[0].id]);
    const ticket = rows[0];

    const ev = await client.query('SELECT status FROM events WHERE id = $1', [eventId]);
    if (ev.rows[0]?.status === 'cancelled') return done('cancelled');
    if (ticket.status !== 'confirmed') return done('notConfirmed');
    if (ticket.checked_in) return done('used');

    const upd = await client.query(
      "UPDATE tickets SET checked_in = true WHERE id = $1 AND checked_in = false AND status = 'confirmed'",
      [ticket.id],
    );
    if (upd.rowCount === 1) return done('released');
    return done('used'); // defesa: nada a marcar, outro já marcou
  });
}

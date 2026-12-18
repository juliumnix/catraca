# F07 — Cancelamento de evento

**Critérios do PRD:** F07-A1 … F07-A5 · **Wave:** 5 · **Módulo:** `src/modules/cancellation` · **Migrações:** `migrations/0600…0699` (nenhuma prevista)

## Decisões técnicas
- **Plug na gestão:** `ctx.ui.managementSections.push` com a seção "Cancelar evento" (botão e aviso de irreversível), visível só para evento `published`. Rota `POST /organizer/events/:id/cancel`
  com `requireRole('organizer')` + dono (`events.getOwned`; senão 404).
- **Transação única (R11):**
  1. `SELECT … FROM events WHERE id=$1 FOR UPDATE` (a mesma trava da compra: nenhuma compra entra no meio do cancelamento);
  2. só `published` cancela (`draft` e `cancelled` → 409); `UPDATE events SET status='cancelled' WHERE id=$1 AND status='published'`;
  3. `UPDATE tickets SET status='refunded' WHERE event_id=$1 AND status='confirmed'`;
  4. `UPDATE tickets SET status='cancelled' WHERE event_id=$1 AND status='pending'`;
  5. `COMMIT` e redireciona para a gestão (302). Tudo acontece na própria requisição, bem abaixo de 10 s.
- **Resposta tardia do gateway:** como `settleTicket` só atua em `pending`, a resposta que chega depois de `cancelled`/`refunded` não altera nada. Nenhum código no F07 precisa saber do gateway; o contrato
  prova isso (XC-11).
- **Irreversível:** nenhuma rota reverte; a edição (F02) e a publicação já rejeitam `cancelled`; compras (F03) recusam (`event_not_available`); a listagem pública e a de parceiros omitem (F02/F03/F05).
- **Vagas:** `seats.available` devolve 0 para evento cancelado (F03).
- **Check-in:** F06 responde `Evento cancelado`.
- A seção de cancelamento coexiste com a de F06 na gestão; a ordem não importa.

## Fora desta feature
Estorno financeiro real (não há gateway real); notificação.

# F03 — Plano

1. **Migração** `0200_tickets.sql`: tabela `tickets` (checks de status e canal, `code` único, índices por `event_id, status` e `buyer_user_id`).
2. **Códigos e ids** `codes.js` (`newTicketId`, `newCode`) + teste de formato e unicidade.
3. **Vagas** `seats.js`: `occupied`, `available` (cancelado = 0), com client opcional.
4. **Compra** `purchases.js`: validação, transação com `FOR UPDATE`, inserção, hook pós-commit; `settleTicket`; `getTicket`; `PurchaseError`. Registrar `ctx.services.purchases` e `ctx.services.seats`.
5. **Vitrine e compra** `routes.js`: `GET /`, `GET /events/:id`, `POST /events/:id/buy`, `GET /my/tickets`.
6. **Testes** em `test/purchases/`: contagem de vagas; compra nasce `pending` com preço e código; esgotado; `settleTicket` aprova, recusa libera vaga, ignora não pendente;
   **concorrência** (30 compras em paralelo em lotação 5 → exatamente 5 sucessos e 25 `sold_out`, repetido em 10 eventos novos, tanto por serviço quanto por HTTP);
   cartão inválido não cria ingresso; e-mail inválido; preço copiado.
7. `./scripts/gates.sh` passa; PR; **sem** relatório.

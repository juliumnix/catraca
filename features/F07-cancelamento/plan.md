# F07 — Plano

1. **Serviço** `cancel.js`: `cancelEvent(eventId, organizerId)` numa transação (`FOR UPDATE` do evento, update do evento e dos ingressos), erros tipados (`not_found`, `not_published`).
2. **Rota e seção** `index.js`: `POST /organizer/events/:id/cancel` (dono; senão 404) e a seção da gestão com o botão.
3. **Testes** em `test/cancellation/`: confirmados → `refunded`, pendentes → `cancelled`, recusados continuam `declined`; cancelar rascunho e cancelar duas vezes → 409;
   edição e publicação depois do cancelamento rejeitadas; compra pela vitrine e pela API recusadas; vagas = 0; check-in `Evento cancelado`.
4. **Corrida com o gateway:** teste com `GATEWAY_DELAY_SCALE` pequeno: ingresso lento pendente, cancelar, esperar o job vencer → continua `cancelled`; confirmado → `refunded` continua.
5. **Corrida com a compra:** compras simultâneas durante o cancelamento (30 paralelas + cancelar) → ao final nenhum ingresso `pending` ou `confirmed` no evento cancelado.
6. `./scripts/gates.sh`; PR da branch `feature/F07-cancelamento`; **sem** relatório.

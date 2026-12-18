# F04 — Plano

1. **Migração** `0300_payment_jobs.sql`.
2. **Regras do cartão** `rules.js`: `outcomeFor(cardNumber)` (tabela acima) e sorteio de atraso com escala; teste unitário de cada final (0001…0004 e outros) e das faixas.
3. **Agendamento** `submit(ticketId, cardNumber)`: insere o job com `due_at = now() + atraso`.
4. **Worker** `worker.js` com `start/stop`, `FOR UPDATE SKIP LOCKED`, chamando `settleTicket`.
5. **Registro** `index.js`: serviço + assinatura do hook de F03 + `start/stop`.
6. **Testes** em `test/gateway/`: cada final com `GATEWAY_DELAY_SCALE` pequeno; recusa libera vaga; ticket pendente sobrevive a `stop()`/`start()`;
   dois workers concorrentes não liquidam o mesmo job duas vezes; o cartão nunca é gravado.
7. `./scripts/gates.sh`; PR da branch `feature/F04-gateway`; **sem** relatório.

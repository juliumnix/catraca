# F04 — Plano

1. **Migração** `0300_payment_jobs.sql`.
2. **Regras do cartão** `rules.js`: `outcomeFor(cardNumber)` pelo **final de 4 dígitos** (tabela acima; só 0001–0004 são especiais, qualquer outro final recusa em 2–5 s) e sorteio de atraso com escala; teste unitário de cada final (0001…0004 e outros) e das faixas.
3. **Agendamento** `submit(ticketId, cardNumber)`: insere o job com `due_at = now() + atraso`.
4. **Worker** `worker.js` com `start/stop`, `FOR UPDATE SKIP LOCKED`, chamando `settleTicket`.
5. **Registro** `index.js`: serviço + assinatura do hook de F03 + `start/stop`.
6. **Testes** em `test/gateway/`: cada final com `GATEWAY_DELAY_SCALE` pequeno; recusa libera vaga; ticket pendente sobrevive a `stop()`/`start()`;
   dois workers concorrentes não liquidam o mesmo job duas vezes; o cartão nunca é gravado.
7. **Reconciliador de órfãos** (correção pós-avaliação, F04-C10): `worker.js` ganha `reconcile()` (pending sem job e mais velho que a carência `ctx.config.gatewayOrphanGraceMs`,
   padrão 30 s, lida a cada ciclo → `settleTicket(id, 'declined')`; advisory lock; relógio do banco) chamado pelo laço; testes em `test/gateway/orphans.test.js`
   (órfão antigo recusado e vaga liberada; mais novo que a carência, com job, `confirmed`/`cancelled` sem job: intocados; vários workers; laço com compra normal no prazo).
8. `./scripts/gates.sh`; PR da branch `feature/F04-gateway`; **sem** relatório.

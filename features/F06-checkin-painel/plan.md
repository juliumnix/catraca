# F06 — Plano

1. **Painel** `dashboard.js`: uma consulta agregada por evento + formatação de moeda `R$ 1.234,56`; teste unitário do formatador e do cálculo com ingressos de todos os status
   e dos dois canais.
2. **Check-in** `checkin.js`: função `checkIn(eventId, code)` com a lista ordenada de 5 situações numa transação; teste de cada mensagem e de dupla entrada concorrente
   (dois check-ins simultâneos do mesmo código → exatamente um `Entrada liberada`).
3. **Plug** `index.js`: registra as seções em `ctx.ui.managementSections` e a rota `POST /organizer/events/:id/checkin` (dono do evento; senão 404).
4. **Testes de acesso** (R13): organizador B no check-in e no painel de A → 404; participante 403; visitante 302.
5. **Testes de integração** com `purchases`: ingressos da vitrine e da API entram nos números; preço alterado no meio mantém a receita pelo preço de cada compra.
6. `./scripts/gates.sh`; PR da branch `feature/F06-checkin-painel`; **sem** relatório.

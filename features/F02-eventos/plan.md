# F02 — Plano

1. **Migração** `0100_events.sql` (tabela, checks de capacidade e preço, índice por `organizer_id` e por `status, starts_at`).
2. **Validação** `validate.js`: parse de preço em reais para centavos, data futura, inteiros; testes unitários com casos de borda
   (`10`, `10,5`, `10.50`, `0`, `-1`, `abc`; início agora e no passado).
3. **Serviço** `service.js`: `create`, `get`, `getOwned`, `listPublished`, `listByOrganizer`, `update`, `publish`; registrado em `ctx.services.events`.
4. **Rotas do organizador** (`routes.js`), todas com `requireRole('organizer')`: lista, novo, criar, gestão, editar, publicar. A gestão renderiza o cabeçalho,
   o formulário e as `ctx.ui.managementSections`.
5. **Segurança de acesso:** evento de outro organizador → 404 sem dados; teste com os dois organizadores da seed.
6. **Testes** em `test/events/`: validações (R01), rascunho fora da lista pública (R02), lotação com `seats` simulado (R03), isolamento entre organizadores (R13),
   `getOwned`, evento `cancelled` não edita.
7. `./scripts/gates.sh` passa; abrir PR; **não** escrever relatório.

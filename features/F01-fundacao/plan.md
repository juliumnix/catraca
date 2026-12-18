# F01 — Plano

O harness (compose, `scripts/`, `src/app.js`, `src/db.js`, `src/migrate.js`, `test/helpers.js`) já existe antes desta feature; ela
entra por `src/modules/accounts`.

1. **Migrações** `migrations/0001_users.sql` e `0002_sessions.sql` (tabelas e índice único em `lower(email)`).
2. **Senhas** `src/modules/accounts/password.js` (`hash`, `verify`) + teste unitário.
3. **Sessões e serviço** `service.js`: `createParticipant`, `authenticate`, `createSession`, `currentUser(request)`, `destroySession`, `findById`.
4. **`requireRole`** e o layout `ctx.ui.layout` (`layout.js`).
5. **Rotas** `GET/POST /register`, `GET/POST /login`, `POST /logout`, `GET /me` (o `GET /health` já existe no núcleo).
6. **Seed** `seed(ctx)` exportada por `src/modules/accounts/index.js`; o `src/server.js` já a chama depois das migrações.
7. **Testes** em `test/accounts/`: cadastro e e-mail repetido, hash da senha, login/logout, `requireRole` (visitante, participante, organizador),
   seed duas vezes, ausência de rota de cadastro de organizador.
8. `./scripts/gates.sh` passa; abrir PR; **não** escrever relatório de avaliação.

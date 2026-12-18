# Arquitetura compartilhada

Documento que todos os agentes leem antes de implementar. As features só conversam pelos **serviços** descritos aqui, o que
permite implementar a wave 4 em paralelo sem edição cruzada de arquivos.

## Stack

Node.js 22 (ESM, JavaScript) · Fastify 5 · PostgreSQL 17 (`pg`) · HTML renderizado no servidor · testes com `node:test` contra um
Postgres real · tudo em Docker Compose. Sem build de front. Dependências: `fastify`, `@fastify/formbody`, `@fastify/cookie`, `pg`.

## Layout

```
src/server.js            sobe o app, roda migrações e seed, inicia os módulos
src/app.js               buildApp(): cria o Fastify, o ctx, descobre e registra os módulos
src/db.js                pool pg + withTx(fn)
src/migrate.js           aplica migrations/*.sql em ordem (tabela schema_migrations)
src/config.js            variáveis de ambiente (ver .env.example)
src/modules/<nome>/      um diretório por feature; index.js exporta { name, register(app, ctx), seed?(ctx), start?(ctx), stop?(ctx) }
migrations/NNNN_x.sql    faixas por feature: F01 0001–0099, F02 0100–0199, F03 0200–0299, F04 0300–0399, F05 0400–0499, F06 0500–0599, F07 0600–0699
test/<feature>/*.test.js testes da feature
scripts/                 up.sh, down.sh, gates.sh, check-docs.js
features/F0X-nome/       spec.md, plan.md, contract.md, evals/ (relatórios)
```

Os módulos são descobertos pela listagem de `src/modules/*` em ordem alfabética: **adicionar uma feature não exige editar
arquivo compartilhado**. A pasta de cada módulo é do dono da feature; um agente não edita a pasta de outro módulo.

| Pasta do módulo | Feature |
|---|---|
| `src/modules/accounts` | F01 |
| `src/modules/events` | F02 |
| `src/modules/purchases` | F03 |
| `src/modules/gateway` | F04 |
| `src/modules/partner` | F05 |
| `src/modules/checkin` | F06 |
| `src/modules/cancellation` | F07 |

## ctx e serviços

`ctx = { db, config, services: {}, ui: { layout, managementSections: [] }, hooks: { onTicketCreated(fn), emitTicketCreated(payload) } }`. Um módulo
registra os próprios serviços em `ctx.services.<nome>` dentro de `register`. Nenhum módulo importa o código de outro; usa `ctx.services`.
**Os serviços de outros módulos são lidos em tempo de requisição, nunca dentro de `register`** (a ordem de registro é alfabética e `gateway` vem antes de
`purchases`). Por isso os hooks pertencem ao núcleo (`src/app.js`): o F04 assina `ctx.hooks.onTicketCreated` em `register`, e o F03 chama
`ctx.hooks.emitTicketCreated` depois do commit da compra.

Ciclo de vida de um módulo: `register(app, ctx)` (rotas e serviços) → `seed?(ctx)` (idempotente, depois das migrações) → `start?(ctx)` (workers) → `stop?(ctx)`.

| Serviço | Dono | Interface |
|---|---|---|
| `ctx.services.accounts` | F01 | `currentUser(request) → user\|null` · `requireRole(role)` preHandler (visitante → 302 `/login`; papel errado → 403) · `createParticipant({name,email,password})` · `findById(id)` |
| `ctx.ui.layout` | F01 | `layout({title, user, body}) → html` (barra com links Entrar/Sair/Meus ingressos/Organizador conforme o papel) |
| `ctx.services.events` | F02 | `get(id)` · `listPublished()` (publicados e não cancelados, por início) · `getOwned(id, organizerId)` (null se não for dono) · `update(id, organizerId, fields)` |
| `ctx.ui.managementSections` | F02 | array de `async ({event, user, request}) → html`; F06 e F07 empurram suas seções na página de gestão |
| `ctx.services.seats` | F03 | `available(eventId, client?) → int` (R05; cancelado = 0) · `occupied(eventId, client?)` |
| `ctx.services.purchases` | F03 | `purchase({eventId, channel, buyerUserId?, buyerEmail, cardNumber}) → {ticket}` ou lança `PurchaseError{code: 'invalid_request'\|'event_not_available'\|'sold_out'}` · `settleTicket(ticketId, outcome)` (`'approved'\|'declined'`; só altera ticket `pending`) · `getTicket(id)` |
| `ctx.hooks` | núcleo | `onTicketCreated(fn)` · `emitTicketCreated({ticket, cardNumber})` (fn recebe `{ticket, cardNumber}`; erro de um assinante não derruba a compra) |

`purchase` valida o cartão (16 dígitos) e o e-mail, depois abre uma transação que trava a linha do evento (`SELECT … FOR UPDATE`),
checa publicado/não cancelado, conta vagas e insere o ingresso `pending` com o preço atual; **só depois do commit** dispara
`onTicketCreated`. O número do cartão nunca é gravado.

## Banco

Tabelas e dono (a migração fica na faixa da feature dona). Ids são strings: `evt_` + 8 caracteres, `tkt_` + 8.

- **users** (F01): `id uuid pk`, `name`, `email unique (lower)`, `password_hash` (scrypt), `role in ('participant','organizer')`, `created_at`.
- **sessions** (F01): `id text pk` (aleatório, 32 bytes hex), `user_id fk`, `expires_at`.
- **events** (F02): `id text pk`, `organizer_id fk users`, `name`, `starts_at timestamptz`, `location`, `capacity int check ≥ 1`,
  `price_cents int check > 0`, `status in ('draft','published','cancelled')`, `created_at`, `updated_at`.
- **tickets** (F03): `id text pk`, `event_id fk`, `code text unique` (8 caracteres A–Z e 2–9), `buyer_user_id uuid null`, `buyer_email`,
  `channel in ('storefront','partner')`, `status in ('pending','confirmed','declined','cancelled','refunded')`,
  `price_cents` (preço vigente na compra), `checked_in boolean default false`, `created_at`.
- **payment_jobs** (F04): `id bigserial pk`, `ticket_id unique fk`, `outcome in ('approved','declined')`, `due_at timestamptz`, `processed_at null`.

Todas as mudanças de status usam `UPDATE … WHERE status = '<esperado>'`: a ordem entre resposta tardia do gateway e cancelamento
não importa.

## Rotas e marcadores HTML (para o avaliador)

Páginas usam `data-testid` e `data-status` estáveis, porque o avaliador lê o HTML. Moeda no formato `R$ 350,00`.

| Rota | Feature | Detalhe |
|---|---|---|
| `GET/POST /register`, `GET/POST /login`, `POST /logout` | F01 | campos `name`, `email`, `password` |
| `GET /` | F03 | vitrine; cartão por evento com `data-testid="event-card"`; sem vaga: texto `Ingressos esgotados` |
| `GET /events/:id`, `POST /events/:id/buy` | F03 | campo `cardNumber`; sucesso 302 → `/my/tickets`; sem vaga: 409 com `Ingressos esgotados` |
| `GET /my/tickets` | F03 | linhas `data-testid="ticket-row"` com `data-status`, `data-testid="ticket-event"`, `data-testid="ticket-code"` |
| `GET /organizer`, `GET /organizer/events/new`, `POST /organizer/events` | F02 | lista só dos próprios eventos |
| `GET /organizer/events/:id`, `POST …/edit`, `POST …/publish` | F02 | página de gestão; erro de formulário: 422 com `data-testid="form-error"` |
| `POST /organizer/events/:id/checkin` | F06 | campo `code`; mensagem em `data-testid="checkin-message"`; painel em `data-testid="dash-confirmed" \| "dash-pending" \| "dash-checkins" \| "dash-available" \| "dash-revenue" \| "dash-refunded"` |
| `POST /organizer/events/:id/cancel` | F07 | seção de cancelamento na gestão |
| `GET /api/partner/events`, `POST /api/partner/events/:id/purchases`, `GET /api/partner/tickets/:id` | F05 | contrato fixo do enunciado |
| `GET /health` | F01 | `{"status":"ok"}` |

Evento de outro organizador na gestão: **404 sem dados do evento**. Visitante em `/organizer*`: 302 `/login`. Participante: 403.

## Configuração (`.env.example`)

`DATABASE_URL`, `PORT=3000`, `PARTNER_API_KEY=catraca-partner-dev-key`, `GATEWAY_DELAY_SCALE=1` (multiplica os atrasos do gateway; os
testes usam um valor pequeno, o padrão segue o brief), `SESSION_TTL_HOURS=24`. Nenhuma chave real em lugar nenhum.

## Seed (F01, idempotente, roda na subida)

| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@catraca.test` | `Catraca#2026` |
| Organizador B | `organizador.b@catraca.test` | `Catraca#2026` |
| Participante | `participante@catraca.test` | `Catraca#2026` |

## Convenções de trabalho dos agentes

- Implementador: lê PRD, esta arquitetura, a spec, o plano e o contrato da própria feature; implementa; roda `./scripts/gates.sh`;
  abre PR. **Não escreve relatório de avaliação e não se aprova.**
- Avaliador: agente com contexto vazio; lê só o contrato, o PRD e o código; exercita o produto; escreve um relatório **novo** em
  `features/<feature>/evals/` (nunca edita um existente) com data, commit avaliado, ferramenta, modelo e veredito por item com evidência.
- O estado do projeto fica em `state/project-state.json` e é atualizado pelo orquestrador depois de cada avaliação.

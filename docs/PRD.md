# PRD — Catraca (MVP)

Catraca vende ingressos para eventos pequenos (shows em bar, workshops, meetups). Este PRD transforma o brief da fundadora em
features que se conectam. A lotação, o gateway assíncrono e o cancelamento são as costuras onde a primeira tentativa quebrou;
por isso cada dependência do grafo tem um critério que atravessa features (seção 5).

Regras do brief: **R01 a R13** (texto no enunciado do desafio; resumo em `docs/regras.md`). Cada regra é citada em pelo menos um
critério abaixo (matriz na seção 7).

## 1. Atores

- **Visitante:** sem login, vê a vitrine.
- **Participante:** cria conta (nome, e-mail, senha), entra, sai, compra, vê os próprios ingressos.
- **Organizador:** conta vem da seed; cria e opera os próprios eventos.
- **Parceiro:** sistema externo; vende pela API de parceiros com `X-Api-Key`.

## 2. Features

| ID | Feature | Wave | Provê | Consome |
|---|---|---|---|---|
| F01 | Fundação: contas, sessões, papéis, seed | 1 | `auth` (cadastro, login, logout, `requireRole`), usuários e papéis, seed idempotente, banco e migrações | — |
| F02 | Eventos e gestão | 2 | `events` (criar, editar, publicar, listar publicados, buscar por id), página de gestão `/organizer/events/:id` com dono verificado | F01 (`requireRole`, usuário atual) |
| F03 | Compra e vagas | 3 | `purchases.createPendingTicket(eventId, buyer, card)`, `purchases.settleTicket(ticketId, outcome)` (idempotente, só atua em pendente), `seats.available(eventId)`, vitrine, "Meus ingressos" | F01 (participante logado), F02 (evento publicado, lotação, preço) |
| F04 | Gateway simulado assíncrono | 4 | `gateway.submit(ticketId, cardNumber)` agenda a resposta pelo final do cartão; worker que chama `settleTicket` quando vence | F03 (`settleTicket`, ticket pendente) |
| F05 | API de parceiros | 4 | `GET /api/partner/events`, `POST /api/partner/events/:id/purchases`, `GET /api/partner/tickets/:id`, autenticação por `X-Api-Key` | F02 (eventos publicados), F03 (`createPendingTicket`, `seats.available`) |
| F06 | Check-in e painel | 4 | `checkin(eventId, code)` com as 5 mensagens de R10, painel `dashboard(eventId)` na página de gestão | F02 (página de gestão, evento), F03 (tickets) |
| F07 | Cancelamento de evento | 5 | `events.cancel(eventId)`: evento cancelado, tickets confirmados→estornados e pendentes→cancelados em transação | F02 (evento, gestão), F03 (tickets, `settleTicket` ignora não pendente), F04 (resposta tardia do gateway) |

## 3. Grafo de dependências e waves

```
F01 ──► F02 ──► F03 ──┬──► F04 ──┐
 │        │            ├──► F05   ├──► F07
 └────────┴────────────┴──► F06 ──┘
```

Arestas (consumidor ← provedor): F02←F01, F03←F01, F03←F02, F04←F03, F05←F02, F05←F03, F06←F02, F06←F03, F07←F02, F07←F03, F07←F04.

| Wave | Features | Execução |
|---|---|---|
| 1 | F01 | sequencial |
| 2 | F02 | sequencial |
| 3 | F03 | sequencial |
| 4 | F04, F05, F06 | **paralela**: uma branch/worktree por feature, um agente por feature, integradas por PRs |
| 5 | F07 | sequencial |

A wave 4 não tem dependência interna: F04, F05 e F06 só consomem F01–F03. Os pontos de conflito esperados (registro de rotas,
README, arquivo de estado) são resolvidos na integração.

## 4. Critérios de aceite por feature

### F01 — Fundação
- F01-A1. Cadastro de participante com nome, e-mail e senha; e-mail repetido é rejeitado; senha guardada com hash.
- F01-A2. Login e logout por sessão; rota protegida redireciona o visitante para o login.
- F01-A3. `requireRole('organizer')` nega participante e visitante (R13).
- F01-A4. A seed cria 2 organizadores e 1 participante, pode rodar de novo sem erro e sem duplicar.
- F01-A5. O organizador não se cadastra pelo produto (não existe rota de cadastro de organizador) (R13).

### F02 — Eventos e gestão
- F02-A1. Evento tem nome, início, local, lotação (inteiro ≥ 1) e preço (> 0); nasce rascunho (R01, R02).
- F02-A2. Data de início no passado é rejeitada ao criar e ao editar (R01).
- F02-A3. Reduzir a lotação abaixo das vagas ocupadas é rejeitado; aumentar é aceito (R03). As vagas ocupadas vêm de `ctx.services.seats` (F03) quando ele existe; a verificação de ponta a ponta com ingressos reais é o XC-03.
- F02-A4. Mudar o preço vale só para compras futuras; as compras passadas guardam o preço pago (R03).
- F02-A5. Publicar torna o evento visível para venda; rascunho nunca aparece na lista pública (R02).
- F02-A6. Cada evento tem a página de gestão `/organizer/events/:id` (R04).
- F02-A7. Cada organizador só lista e acessa os próprios eventos, inclusive pela URL direta (R13).

### F03 — Compra e vagas
- F03-A1. Vagas ocupadas = pendentes + confirmados; disponíveis = lotação − ocupadas; evento cancelado = 0 (R05).
- F03-A2. A compra cria ingresso `pending` com código único, ocupa vaga e responde sem esperar o gateway (R06, R09).
- F03-A3. Sem vaga, a vitrine exibe `Ingressos esgotados` (R07).
- F03-A4. Sob compras simultâneas as vagas ocupadas nunca passam da lotação: 30 compras simultâneas em lotação 5 dão 5 compras e 25 recusas (R07).
- F03-A5. `settleTicket` leva `pending` a `confirmed` ou `declined`; recusa libera a vaga; não altera ingresso que não esteja pendente (R08).
- F03-A6. "Meus ingressos" mostra evento, status e código dos ingressos do participante logado (R09).
- F03-A7. Só evento publicado e não cancelado aceita compra (R02).
- F03-A8. Cartão fora de 16 dígitos é rejeitado antes de criar o ingresso (gateway, regra do brief).

### F04 — Gateway simulado assíncrono
- F04-A1. Final 0001 aprova e final 0003 aprova, com respostas de 2–5 s e 30–40 s; finais 0002, 0004 e demais recusam, com 2–5 s (0004: 30–40 s) (R08).
- F04-A2. A compra devolve a resposta imediatamente; o resultado chega depois pelo worker (R06, R08).
- F04-A3. As respostas pendentes sobrevivem a reinício da aplicação (agendadas no banco).
- F04-A4. O atraso é configurável por `GATEWAY_DELAY_SCALE`; o padrão (1) segue a lista do brief; não exige chave real.

### F05 — API de parceiros
- F05-A1. As 3 rotas seguem o contrato fixo (campos, status, códigos); IDs são strings.
- F05-A2. Sem `X-Api-Key` ou com chave inválida: 401 `{"error":"unauthorized"}` nas 3 rotas.
- F05-A3. Erros da compra nesta ordem: 422 `invalid_request`, 404 `event_not_available`, 409 `sold_out` (R07).
- F05-A4. A listagem traz só eventos publicados e não cancelados, com `availableSeats` conforme R05 (R02, R05).
- F05-A5. `GET /api/partner/tickets/:id` serve ingressos de qualquer canal; ausente: 404 `ticket_not_found`.
- F05-A6. A compra pela API é respondida com 202 e `pending`, e conta na lotação (R06, R07).

### F06 — Check-in e painel
- F06-A1. O check-in na página de gestão devolve a primeira mensagem verdadeira: `Ingresso inválido para este evento`, `Evento cancelado`, `Ingresso não confirmado`, `Ingresso já utilizado`, `Entrada liberada` (R10).
- F06-A2. Check-in só vale para ingresso confirmado do próprio evento; marca `checkedIn` (R10).
- F06-A3. O painel mostra Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados com as definições de R12; receita = soma do preço vigente na compra dos confirmados (R03, R12).
- F06-A4. O painel conta vendas da vitrine e da API (R12).
- F06-A5. Só o dono do evento faz check-in e vê o painel (R13).

### F07 — Cancelamento
- F07-A1. Só evento publicado pode ser cancelado; o cancelamento é irreversível; evento cancelado não edita, não republica, não vende (R11).
- F07-A2. Confirmados viram `refunded` e pendentes viram `cancelled` em até 10 s (R11).
- F07-A3. Resposta tardia do gateway não muda o status de ingresso cancelado ou estornado (R11).
- F07-A4. O evento cancelado sai da vitrine e da listagem da API; a compra pela API responde 404 `event_not_available` (R02, R11).
- F07-A5. Vagas disponíveis = 0 em evento cancelado; o check-in responde `Evento cancelado` (R05, R10, R11).

## 5. Critérios cross-feature (um por dependência)

| ID | Aresta | Critério que prova que o provido chega e funciona no consumidor |
|---|---|---|
| XC-01 | F02←F01 | Organizador logado pela seed cria evento; participante e visitante recebem negação ao abrir `/organizer/*` (R13). |
| XC-02 | F03←F01 | Participante recém-cadastrado compra e vê o ingresso em "Meus ingressos"; visitante é levado ao login ao tentar comprar. |
| XC-03 | F03←F02 | Evento em rascunho não aceita compra; publicado aceita; mudar o preço depois não altera o valor do ingresso já comprado; com 2 ingressos ocupados, reduzir a lotação para 1 é rejeitado pela edição do F02 e aumentar é aceito (R02, R03). |
| XC-04 | F04←F03 | Compra com final 0001 fica `pending` e vira `confirmed` em até 5 s sem ação manual; com 0002 vira `declined` e a vaga é liberada (R05, R08). |
| XC-05 | F05←F02 | Evento publicado por organizador aparece na listagem de parceiros; rascunho não; `availableSeats` bate com a lotação (R02, R05). |
| XC-06 | F05←F03 | Compra pela API ocupa vaga: com lotação 1, a 2ª compra pela API responde 409 `sold_out` e a vitrine exibe `Ingressos esgotados` (R07). |
| XC-07 | F06←F02 | A página de gestão do evento mostra o painel e o campo de check-in só ao dono; outro organizador não vê dados do evento (R04, R13). |
| XC-08 | F06←F03 | Ingresso comprado pela vitrine e outro pela API entram nos números do painel (Confirmados, Receita com preço vigente na compra) e fazem check-in (R10, R12). |
| XC-09 | F07←F02 | Organizador cancela evento pela página de gestão: some da vitrine e da API; edição passa a ser rejeitada (R11). |
| XC-10 | F07←F03 | Confirmados ficam `refunded` e pendentes `cancelled` em até 10 s; vagas disponíveis = 0 (R05, R11). |
| XC-11 | F07←F04 | Compra lenta (final 0003/0004) pendente na hora do cancelamento continua `cancelled` depois de a resposta chegar; compra confirmada continua `refunded` (R11). |

## 6. Fora de escopo

Deploy e qualquer ambiente além do local; gateway de pagamento real, e-mail e notificações; app mobile e qualidade visual;
cadastro de organizador pelo produto; mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso
pelo participante; atualização em tempo real (recarregar a página basta); tratamento de fuso horário além de usar um fuso único.

## 7. Matriz regra → critérios

| Regra | Critérios |
|---|---|
| R01 | F02-A1, F02-A2 |
| R02 | F02-A1, F02-A5, F03-A7, F05-A4, F07-A4, XC-03, XC-05 |
| R03 | F02-A3, F02-A4, F06-A3, XC-03 |
| R04 | F02-A6, XC-07 |
| R05 | F03-A1, F05-A4, F07-A5, XC-04, XC-05, XC-10 |
| R06 | F03-A2, F04-A2, F05-A6 |
| R07 | F03-A3, F03-A4, F05-A3, F05-A6, XC-06 |
| R08 | F03-A5, F04-A1, F04-A2, XC-04 |
| R09 | F03-A2, F03-A6 |
| R10 | F06-A1, F06-A2, F07-A5, XC-08 |
| R11 | F07-A1, F07-A2, F07-A3, F07-A4, F07-A5, XC-09, XC-10, XC-11 |
| R12 | F06-A3, F06-A4, XC-08 |
| R13 | F01-A3, F01-A5, F02-A7, F06-A5, XC-01, XC-07 |

## 8. Decisões que valem para todas as features

- Stack: Node.js 22 (ESM) + Fastify + PostgreSQL 17, páginas renderizadas no servidor, tudo em Docker Compose. Sem build de front.
- R07: a compra roda numa transação que trava a linha do evento (`SELECT … FOR UPDATE`), conta vagas ocupadas e só então insere o ingresso.
- Gateway: tabela `payment_jobs` com `due_at`; um worker no mesmo processo consome com `FOR UPDATE SKIP LOCKED` e chama `settleTicket`.
- `settleTicket` e o cancelamento só atuam em ingressos no status esperado (`UPDATE … WHERE status = 'pending'`), o que torna a ordem entre resposta tardia e cancelamento irrelevante.
- Preço da compra é copiado para o ingresso (`price_cents`) no momento da compra.

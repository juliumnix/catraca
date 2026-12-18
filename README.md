# Catraca

Ingressos para eventos pequenos (shows em bar, workshops, meetups), construído em modo agente a partir de um brief: PRD, spec/plano/contrato por feature,
implementação por agentes em waves (uma delas em paralelo, integrada por PRs) e avaliação por um agente separado do implementador.

## Como rodar

Pré-requisitos: Docker (com Compose v2) e Git. O produto roda em container; o Node só é necessário dentro das imagens.

```bash
./scripts/up.sh      # constrói, sobe banco e app, aplica migrações e a seed (um comando)
./scripts/gates.sh   # verificação de documentos + testes automatizados (no container)
./scripts/down.sh    # derruba tudo que a subida iniciou (containers, rede e volume do banco)
```

Depois de `down.sh` e `up.sh` de novo, as credenciais abaixo continuam valendo (a seed é idempotente e roda em toda subida). Para usar outra porta no host:
`APP_PORT=3101 ./scripts/up.sh`.

## Endereços

- `$WEB`: http://localhost:3000
- `$API`: http://localhost:3000 (rotas `/api/partner/*`, cabeçalho `X-Api-Key`)

## Credenciais (seed)

| Papel | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@catraca.test` | `Catraca#2026` |
| Organizador B | `organizador.b@catraca.test` | `Catraca#2026` |
| Participante | `participante@catraca.test` | `Catraca#2026` |

Chave de parceiro: `catraca-partner-dev-key`. O gateway de pagamento é **simulado** e é o padrão: nenhuma chave real, nenhuma chamada de rede. O final do cartão
(16 dígitos) decide: `0001` aprova em 2–5 s, `0002` recusa em 2–5 s, `0003` aprova em 30–40 s, `0004` recusa em 30–40 s, qualquer outro recusa em 2–5 s.

Exemplo da API de parceiros:

```bash
curl -s -H 'X-Api-Key: catraca-partner-dev-key' $API/api/partner/events
curl -s -X POST -H 'X-Api-Key: catraca-partner-dev-key' -H 'Content-Type: application/json' \
  -d '{"buyerEmail":"ana@exemplo.test","cardNumber":"4000000000000001"}' \
  $API/api/partner/events/<id>/purchases
```

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD (features, Provides/Consumes, grafo, waves, critérios, fora de escopo) | [`docs/PRD.md`](docs/PRD.md) |
| Regras do brief (R01–R13) | [`docs/regras.md`](docs/regras.md) |
| Arquitetura compartilhada | [`docs/arquitetura.md`](docs/arquitetura.md) |
| Spec, plano e contrato de cada feature | [`features/F01-fundacao`](features/F01-fundacao), [`F02-eventos`](features/F02-eventos), [`F03-compra-e-vagas`](features/F03-compra-e-vagas), [`F04-gateway`](features/F04-gateway), [`F05-api-parceiros`](features/F05-api-parceiros), [`F06-checkin-painel`](features/F06-checkin-painel), [`F07-cancelamento`](features/F07-cancelamento) |
| Relatórios de avaliação | `features/<feature>/evals/` (um arquivo por avaliação, nunca editado depois do commit) |
| Estado do projeto | [`state/project-state.json`](state/project-state.json) |
| AGENTS.md (comandos, regras, mapa) e CLAUDE.md (aponta para ele) | [`AGENTS.md`](AGENTS.md), [`CLAUDE.md`](CLAUDE.md) |
| Harness | `scripts/up.sh`, `scripts/down.sh`, `scripts/gates.sh`, `scripts/check-docs.js`, `compose.yaml` |

### Wave paralela (wave 4): F04, F05 e F06 em branches e worktrees separados

Os três agentes trabalharam ao mesmo tempo, cada um no seu worktree, e a integração foi por PRs mergeados na `main`:

| Feature | Branch | PR |
|---|---|---|
| F04 Gateway simulado e assíncrono | `feature/F04-gateway` | [#6](https://github.com/juliumnix/catraca/pull/6) |
| F05 API de parceiros | `feature/F05-api-parceiros` | [#4](https://github.com/juliumnix/catraca/pull/4) |
| F06 Check-in e painel | `feature/F06-checkin-painel` | [#5](https://github.com/juliumnix/catraca/pull/5) |

O primeiro commit de cada PR precede o último commit dos outros dois (primeiros: F04 13:56:59, F05 13:59:39, F06 14:00:19; últimos: F06 14:08:41, F04 14:16:30,
F05 14:32:08, em UTC de 2026-12-18).

### Demais PRs

| PR | Conteúdo |
|---|---|
| [#1](https://github.com/juliumnix/catraca/pull/1) | F01 Fundação (wave 1) |
| [#2](https://github.com/juliumnix/catraca/pull/2) | F02 Eventos (wave 2) |
| [#3](https://github.com/juliumnix/catraca/pull/3) | F03 Compra e vagas (wave 3) |
| [#7](https://github.com/juliumnix/catraca/pull/7) | F04: correções achadas na avaliação (gateway decidia pelo último dígito, e não pelo final de 4 dígitos do cartão; reconciliador de ingresso órfão) |
| [#8](https://github.com/juliumnix/catraca/pull/8) | F07 Cancelamento (wave 5) |

## Decisões

**Stack e por quê.** Node.js 22 (ESM) + Fastify 5 + PostgreSQL 17 (`pg`), HTML renderizado no servidor, Docker Compose. Poucas dependências (`fastify`,
`@fastify/formbody`, `@fastify/cookie`, `pg`), nenhuma ferramenta de build, testes com `node:test` contra um Postgres real. O ponto decisivo é a lotação
sob concorrência (R07): um banco relacional com transações e travas de linha resolve isso sem coordenação extra no aplicativo, e o servidor HTML evita um
build de front-end que o avaliador teria de reproduzir. Cada feature é um módulo em `src/modules/<nome>/`, descoberto automaticamente; os módulos só se falam por
`ctx.services` e `ctx.hooks`, o que permitiu três agentes trabalharem em paralelo sem se atropelar (detalhes em [`docs/arquitetura.md`](docs/arquitetura.md)).

**Como R07 (nunca vender além da lotação) é garantido.** A compra abre uma transação, trava a linha do evento com `SELECT … FROM events WHERE id = $1 FOR UPDATE`,
conta os ingressos que ocupam vaga (pendentes e confirmados) e só então insere. Duas compras do mesmo evento se serializam nessa trava; compras de eventos
diferentes não se bloqueiam. O mesmo serviço atende a vitrine e a API de parceiros, então a regra vale para os dois canais. O cancelamento usa a **mesma trava**, por
isso compra e cancelamento também se serializam. Evidência: o teste de 30 compras simultâneas em lotação 5 (5 aceitas, 25 esgotadas) existe nos testes
automatizados e foi repetido pelos avaliadores por HTTP, com rajadas de 30 a 300 requisições. Tirar o `FOR UPDATE` faz esses testes falharem.

**Como o gateway assíncrono funciona.** A compra termina na hora com o ingresso `pending` (a resposta nunca espera o gateway). Depois do commit, a F03 dispara o hook
`onTicketCreated`; o módulo do gateway decide o desfecho pelo final do cartão, grava só `approved`/`declined` e a hora de vencimento em `payment_jobs` (o número do
cartão nunca é gravado nem logado) e um worker, com `FOR UPDATE SKIP LOCKED`, liquida cada job quando vence, via `purchases.settleTicket`, que só altera ingressos
`pending`. Como o job é persistido, reiniciar o app no meio da espera não perde nem duplica pagamentos. Uma resposta tardia sobre um ingresso já cancelado não muda
nada. Um reconciliador recusa ingressos `pending` sem job depois de 30 s (caso de o processo morrer entre o commit da compra e a criação do job).

**Como a avaliação foi isolada.** Quem implementa não avalia. Cada feature foi avaliada por um agente separado, iniciado com contexto vazio, apontado para uma cópia
limpa do commit avaliado (checkout destacado, sem o histórico da conversa do implementador) e instruído a partir só do contrato e do comportamento observado:
subir o produto, exercitar cada item com `curl` e `psql`, montar as corridas por conta própria e tentar quebrar. Cada relatório é um arquivo novo em
`features/<feature>/evals/`, nunca editado depois do commit, com data, commit avaliado, ferramenta, modelo e veredito por item com evidência. Quando um item reprova,
o relatório reprovado fica no histórico, o defeito volta ao implementador e um **novo** avaliador, também de contexto vazio, gera um novo relatório. O arquivo de estado
aponta para o relatório mais recente de cada feature, e o mais recente de cada uma aprova todos os itens.

Reprovações reais que o processo pegou: a F05 reprovou duas vezes (ids de rota longos e percent-encoding inválido faziam o roteador do Fastify responder 400
antes da autenticação, contra o contrato fixo da API) e foi corrigida na raiz (`maxParamLength` e `rewriteUrl`). A F04 teve três avaliações: a primeira aprovou, a segunda
reprovou ao medir cartões que a primeira não testou (o gateway decidia pelo último dígito do cartão; `4111111111111111` era aprovado, quando só o final `0001` aprova, e a causa
estava numa frase imprecisa da spec, também corrigida) e a terceira aprovou depois da correção. Essa avaliação também achou o risco do ingresso órfão em caso de SIGKILL,
tratado pelo reconciliador. Os três relatórios da F04 e os três da F05 estão em `features/*/evals/`.

## Limites conhecidos

- A sessão é guardada em claro na tabela `sessions` (o valor do cookie é o id). Em produção seria guardado um hash.
- O cartão é simulado: não há integração com adquirente real, por definição do brief.
- URLs acima de ~16 KB são recusadas pelo próprio servidor HTTP do Node (431) antes da aplicação.
- A mensagem do check-in é guardada em memória do processo (um único app por instalação, como no compose deste repositório).

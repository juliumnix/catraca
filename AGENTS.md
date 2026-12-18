# AGENTS.md — Catraca

Porta de entrada para agentes. Leia isto, depois `docs/PRD.md`, `docs/arquitetura.md` e a pasta da sua feature em `features/`.

## Comandos (a partir da raiz; exigem Docker)

| O quê | Comando |
|---|---|
| Subir tudo (banco, app, seed) | `./scripts/up.sh` → http://localhost:3000 (porta do host: `APP_PORT`) |
| Derrubar tudo que a subida iniciou | `./scripts/down.sh` |
| Gates: verificação de documentos + testes automatizados | `./scripts/gates.sh` |

Gateway de pagamento **simulado** por padrão; nenhuma chave real. Em worktrees paralelos use portas diferentes (`APP_PORT=3101 ./scripts/up.sh`); o
nome do projeto do compose é o da pasta, então bancos e containers não colidem.

## Regras do projeto

1. **Regras R01–R13** estão em `docs/regras.md`. Cite o ID da regra nos testes e nos commits.
2. **Uma feature por agente; uma pasta de módulo por feature** (`src/modules/<nome>/`). Não edite o módulo de outra feature; use `ctx.services`
   (`docs/arquitetura.md`). Serviços de outros módulos são lidos em tempo de requisição, nunca em `register`.
3. **Lotação (R07):** a compra trava a linha do evento (`SELECT … FOR UPDATE`) dentro da transação. Não conte vagas fora dessa transação.
4. **Mudança de status só com `UPDATE … WHERE status = '<esperado>'`.** Resposta tardia do gateway e cancelamento nunca se sobrepõem.
5. O número do cartão nunca é gravado nem logado.
6. Migrações só na faixa da sua feature (`migrations/NNNN_*.sql`) e nunca se editam depois de mergeadas.
7. **Quem implementa não avalia.** Não escreva relatório de avaliação da sua feature e não marque `done` no estado.
8. Todo PR passa em `./scripts/gates.sh` antes de abrir.

## Fluxo de uma feature

implementar (branch `feature/<ID>-<nome>`) → `./scripts/gates.sh` → PR → **avaliador separado** (contexto vazio) lê `features/<feature>/contract.md`,
exercita o produto e grava um relatório novo em `features/<feature>/evals/AAAA-MM-DDTHHMM-<sha7>.md` → itens reprovados voltam para correção e para uma nova
avaliação, com outro relatório, até o mais recente aprovar tudo → o orquestrador atualiza `state/project-state.json`.

Formato do relatório: data, commit avaliado, ferramenta, modelo, e para cada item do contrato: `PASS` ou `FAIL` com a evidência (comando e saída, resposta HTTP, screenshot).
Relatórios nunca são editados depois do commit que os criou.

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD (features, grafo, waves, critérios, fora de escopo) | `docs/PRD.md` |
| Regras do brief | `docs/regras.md` |
| Arquitetura compartilhada | `docs/arquitetura.md` |
| Spec, plano, contrato e relatórios de cada feature | `features/F0X-<nome>/{spec,plan,contract}.md`, `features/F0X-<nome>/evals/` |
| Estado do projeto | `state/project-state.json` |
| Código | `src/`, `migrations/`, `test/` |
| Scripts de ambiente | `scripts/` |

## Seed (idempotente, roda na subida)

Organizadores `organizador.a@catraca.test` e `organizador.b@catraca.test`, participante `participante@catraca.test`; senha `Catraca#2026`.
Chave de parceiro: `catraca-partner-dev-key` (cabeçalho `X-Api-Key`).

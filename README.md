# Catraca

Ingressos para eventos pequenos (shows em bar, workshops, meetups), construído em modo agente a partir de um brief. As features foram
especificadas em um PRD, implementadas por agentes em waves (uma delas em paralelo, integrada por PRs) e avaliadas por um agente separado do implementador.

> Em construção. As seções abaixo são preenchidas ao longo das waves; o estado real está em `state/project-state.json`.

## Como rodar

Pré-requisitos: Docker (com Compose v2), Git e Node.js LTS (só para os comandos de conferência; o produto roda em container).

```bash
./scripts/up.sh      # sobe banco e app, aplica migrações e seed
./scripts/gates.sh   # verificação de documentos + testes automatizados
./scripts/down.sh    # derruba tudo que a subida iniciou (containers, rede e volume)
```

## Endereços

- `$WEB`: http://localhost:3000
- `$API`: http://localhost:3000 (rotas `/api/partner/*`)

## Credenciais (seed)

| Papel | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@catraca.test` | `Catraca#2026` |
| Organizador B | `organizador.b@catraca.test` | `Catraca#2026` |
| Participante | `participante@catraca.test` | `Catraca#2026` |

Chave de parceiro: `catraca-partner-dev-key` (cabeçalho `X-Api-Key`). O gateway de pagamento é simulado: cartão de 16 dígitos, o final decide (0001 aprova em 2–5 s,
0002 recusa em 2–5 s, 0003 aprova em 30–40 s, 0004 recusa em 30–40 s, outros recusam em 2–5 s).

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD | [`docs/PRD.md`](docs/PRD.md) |
| Regras do brief (R01–R13) | [`docs/regras.md`](docs/regras.md) |
| Arquitetura compartilhada | [`docs/arquitetura.md`](docs/arquitetura.md) |
| Spec, plano, contrato e relatórios por feature | [`features/`](features/) |
| Estado do projeto | [`state/project-state.json`](state/project-state.json) |
| AGENTS.md | [`AGENTS.md`](AGENTS.md) |
| PRs da wave paralela | (preenchido na entrega) |

## Decisões

(preenchido na entrega: stack e motivo, R07 sob concorrência, resposta assíncrona do gateway, isolamento do avaliador)

# F04 — Gateway simulado assíncrono

**Critérios do PRD:** F04-A1 … F04-A4 · **Wave:** 4 (paralela com F05 e F06) · **Módulo:** `src/modules/gateway` · **Migrações:** `migrations/0300…0399`

## Decisões técnicas
- **Assinatura:** em `register`, `ctx.hooks.onTicketCreated(({ticket, cardNumber}) => gateway.submit(ticket.id, cardNumber))` (o hook é do núcleo, então a ordem de registro não importa). O F04 **não** é chamado
  pela rota: ele reage ao ingresso criado, então vitrine e API recebem o mesmo comportamento sem código extra.
- **Tabela `payment_jobs`** (`0300_payment_jobs.sql`): `ticket_id` único, `outcome`, `due_at`, `processed_at`. O desfecho é decidido pelo **final de 4 dígitos** do cartão (os 4 últimos) na hora de agendar; só `approved`/`declined` e o `due_at` são gravados. O cartão nunca é gravado nem logado.
- **Tabela de comportamento (R08, enunciado):**

  | Final | Resultado | Atraso |
  |---|---|---|
  | 0001 | `approved` | 2–5 s |
  | 0002 | `declined` | 2–5 s |
  | 0003 | `approved` | 30–40 s |
  | 0004 | `declined` | 30–40 s |
  | qualquer outro final de 4 dígitos (≠ 0001–0004) | `declined` | 2–5 s |

  "Final" são os **4 últimos dígitos**, não o último dígito: `…0011`, `…0013`, `…1111`, `…4444` (ex.: `4111111111111111`, `5555555555554444`) são "outro final" e recusam em 2–5 s.

  O atraso é sorteado uniformemente na faixa e multiplicado por `GATEWAY_DELAY_SCALE` (padrão 1 = comportamento do brief; os testes usam 0.001).
- **Worker** (`start(ctx)`): laço a cada 250 ms; `SELECT … FROM payment_jobs WHERE processed_at IS NULL AND due_at <= now() ORDER BY due_at FOR UPDATE SKIP LOCKED LIMIT 20`;
  para cada job chama `ctx.services.purchases.settleTicket(ticket_id, outcome)` e marca `processed_at`. Falha ao liquidar não perde o job (fica para o próximo ciclo).
- **Reinício:** como os jobs estão no banco, uma aplicação reiniciada continua liquidando os pendentes (F04-A3). `stop()` para o laço.
- **Reconciliador de ingressos órfãos (F04-A3, R07, R08; contrato F04-C10):** a compra confirma o ingresso `pending` no banco e **só depois** o hook insere o job. Se o
  processo morrer (SIGKILL, crash, queda do container) entre o commit e a inserção, sobra um `pending` **sem** linha em `payment_jobs`, que nunca é liquidado e
  ocupa uma vaga para sempre (R07: pendente ocupa vaga). O cartão nunca é gravado, então o gateway não pode refazer a decisão. O worker, além dos jobs, executa
  uma varredura: ingresso `pending` **sem job** e criado há mais do que a **carência** é liquidado como `declined` por `ctx.services.purchases.settleTicket(id, 'declined')`
  (lido em tempo de uso), o que devolve a vaga. É a única resolução segura com o cartão desconhecido; o log traz só o id do ingresso.
  - **Carência:** padrão 30 s (`ctx.config.gatewayOrphanGraceMs`, lido a cada ciclo; ausente ou inválido = padrão). Existe para **não** recusar um ingresso cujo hook ainda está inserindo o job.
  - **Tempo:** sempre o relógio do banco (`created_at <= now() - carência`). A varredura roda no máximo a cada metade da carência (teto de 5 s), no mesmo laço de 250 ms.
  - **Concorrência:** advisory lock de transação (um worker reconcilia por vez) e, em última instância, o `UPDATE … WHERE status = 'pending'` do `settleTicket` (idempotente); lote de 20 por varredura, repetida enquanto o lote vier cheio (teto de 10 lotes = 200 órfãos por chamada; sobrando, o ciclo seguinte continua sem esperar), de modo que centenas de órfãos são drenados em poucos segundos.
  - **Nunca toca:** ingresso com job (processado ou não) nem ingresso fora de `pending` (`confirmed`, `cancelled`, `declined`, `refunded`). Compras normais e os tempos 2–5 s / 30–40 s não mudam.
  - Se o hook inserir o job depois de o órfão já ter sido recusado (só ocorre se o hook demorar mais que a carência), o job é inofensivo: o worker o liquida e `settleTicket` não altera ingresso que não está `pending`.
- **Sem chave real:** nenhuma credencial, URL externa ou rede; o gateway é local.
- Tempo máximo de confirmação do cartão `0001`: até 5 s depois da compra (+ meio segundo do laço).

## Interfaces providas
`ctx.services.gateway.submit(ticketId, cardNumber)`, `ctx.services.gateway.outcomeFor(cardNumber) → {outcome, minMs, maxMs}` (puro, testável).

## Fora desta feature
Mudar status por cancelamento (F07); a regra de "só atua em pendente" já está em `settleTicket` (F03).

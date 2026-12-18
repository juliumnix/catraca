# F04 — Gateway simulado assíncrono

**Critérios do PRD:** F04-A1 … F04-A4 · **Wave:** 4 (paralela com F05 e F06) · **Módulo:** `src/modules/gateway` · **Migrações:** `migrations/0300…0399`

## Decisões técnicas
- **Assinatura:** em `register`, `ctx.hooks.onTicketCreated(({ticket, cardNumber}) => gateway.submit(ticket.id, cardNumber))` (o hook é do núcleo, então a ordem de registro não importa). O F04 **não** é chamado
  pela rota: ele reage ao ingresso criado, então vitrine e API recebem o mesmo comportamento sem código extra.
- **Tabela `payment_jobs`** (`0300_payment_jobs.sql`): `ticket_id` único, `outcome`, `due_at`, `processed_at`. O cartão é reduzido ao **último dígito** na hora de agendar; o número nunca é gravado.
- **Tabela de comportamento (R08, enunciado):**

  | Final | Resultado | Atraso |
  |---|---|---|
  | 0001 | `approved` | 2–5 s |
  | 0002 | `declined` | 2–5 s |
  | 0003 | `approved` | 30–40 s |
  | 0004 | `declined` | 30–40 s |
  | qualquer outro | `declined` | 2–5 s |

  O atraso é sorteado uniformemente na faixa e multiplicado por `GATEWAY_DELAY_SCALE` (padrão 1 = comportamento do brief; os testes usam 0.001).
- **Worker** (`start(ctx)`): laço a cada 250 ms; `SELECT … FROM payment_jobs WHERE processed_at IS NULL AND due_at <= now() ORDER BY due_at FOR UPDATE SKIP LOCKED LIMIT 20`;
  para cada job chama `ctx.services.purchases.settleTicket(ticket_id, outcome)` e marca `processed_at`. Falha ao liquidar não perde o job (fica para o próximo ciclo).
- **Reinício:** como os jobs estão no banco, uma aplicação reiniciada continua liquidando os pendentes (F04-A3). `stop()` para o laço.
- **Sem chave real:** nenhuma credencial, URL externa ou rede; o gateway é local.
- Tempo máximo de confirmação do cartão `0001`: até 5 s depois da compra (+ meio segundo do laço).

## Interfaces providas
`ctx.services.gateway.submit(ticketId, cardNumber)`, `ctx.services.gateway.outcomeFor(cardNumber) → {outcome, minMs, maxMs}` (puro, testável).

## Fora desta feature
Mudar status por cancelamento (F07); a regra de "só atua em pendente" já está em `settleTicket` (F03).

# F03 — Compra e vagas

**Critérios do PRD:** F03-A1 … F03-A8 · **Wave:** 3 · **Módulo:** `src/modules/purchases` · **Migrações:** `migrations/0200…0299`

## Decisões técnicas
- **Vagas (R05):** `occupied = count(tickets where status in ('pending','confirmed'))`; `available = capacity − occupied`, e `0` se o evento está `cancelled`.
  `ctx.services.seats.available/occupied(eventId, client?)` aceitam um client de transação.
- **Compra (`purchases.purchase`)** — todo o fluxo numa função, usada pela vitrine (F03) e pela API de parceiros (F05):
  1. valida **antes** de tocar o banco: `buyerEmail` com formato de e-mail e `cardNumber` com exatamente 16 dígitos → senão `PurchaseError('invalid_request')`;
  2. `BEGIN`; `SELECT … FROM events WHERE id=$1 FOR UPDATE` (a trava serializa compras do mesmo evento — **é isso que garante R07 sob concorrência**);
  3. evento inexistente, `draft` ou `cancelled` → `PurchaseError('event_not_available')`;
  4. `occupied >= capacity` → `PurchaseError('sold_out')`;
  5. `INSERT` do ingresso `pending` com `price_cents` do evento naquele instante, `code` único (8 caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, com retentativa em colisão) e `id` `tkt_`+8;
  6. `COMMIT`; só depois `await ctx.hooks.emitTicketCreated({ticket, cardNumber})` (F04 assina; sem F04 o ingresso fica pendente). O cartão nunca é gravado nem logado.
- A ordem dos erros é a do contrato da API (R07 e o enunciado): `invalid_request`, depois `event_not_available`, depois `sold_out`.
- **`settleTicket(ticketId, outcome)`:** `UPDATE tickets SET status=… WHERE id=$1 AND status='pending'`; `approved → confirmed`, `declined → declined`. Retorna se
  alterou. Idempotente e **nunca** mexe em ingresso que não esteja pendente. A recusa libera a vaga porque `declined` não conta em `occupied` (R08).
- **Vitrine:** `GET /` lista `events.listPublished()`; cada cartão mostra nome, data, local, preço em `R$ 0,00` e as vagas; com `available = 0`, o texto `Ingressos esgotados`
  no lugar do formulário de compra. `GET /events/:id` (publicado e não cancelado; senão 404).
- **Comprar:** `POST /events/:id/buy` (campo `cardNumber`) exige participante logado (visitante → 302 `/login`; organizador → 403). Sucesso: 302 para `/my/tickets`.
  `sold_out` → 409 com `Ingressos esgotados`; `invalid_request` → 422 com `data-testid="form-error"`; `event_not_available` → 404.
- **Meus ingressos:** `GET /my/tickets` (participante logado): uma linha por ingresso com evento, rótulo do status (pendente, confirmado, recusado, cancelado, estornado)
  e código (marcadores `data-testid`/`data-status` de `docs/arquitetura.md`).
- **Edição de lotação (R03):** F03 fornece `seats.occupied`, que o F02 usa para rejeitar lotação abaixo das vagas ocupadas.

## Fora desta feature
Cobrança real/gateway (F04), API de parceiros (F05), check-in e painel (F06), cancelamento (F07).

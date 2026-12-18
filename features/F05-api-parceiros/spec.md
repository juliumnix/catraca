# F05 — API de parceiros

**Critérios do PRD:** F05-A1 … F05-A6 · **Wave:** 4 (paralela com F04 e F06) · **Módulo:** `src/modules/partner` · **Migrações:** `migrations/0400…0499` (nenhuma prevista)

## Decisões técnicas
- **Autenticação:** hook `preHandler` do prefixo `/api/partner`: compara `X-Api-Key` com `config.partnerApiKey` (`PARTNER_API_KEY`, padrão `catraca-partner-dev-key`) em tempo
  constante; ausente ou inválida → **401** `{"error":"unauthorized"}` **antes** de qualquer validação, nas 3 rotas.
- **`GET /api/partner/events`:** `events.listPublished()` mapeado para `{id, name, startsAt, priceCents, availableSeats}`; `startsAt` em ISO 8601 com deslocamento
  (ex.: `2026-12-05T21:00:00-03:00`); `availableSeats = seats.available(id)` (R05). Eventos em rascunho ou cancelados não aparecem.
- **`POST /api/partner/events/{eventId}/purchases`:** corpo JSON `{buyerEmail, cardNumber}`. Chama `purchases.purchase({channel:'partner', buyerEmail, cardNumber, eventId})`.
  Mapeamento de erros na ordem do enunciado: `PurchaseError('invalid_request')` → **422** `{"error":"invalid_request"}`; `event_not_available` → **404**
  `{"error":"event_not_available"}`; `sold_out` → **409** `{"error":"sold_out"}`. Sucesso → **202** `{"ticketId","code","status":"pending"}`. O parser de JSON do Fastify devolve
  erro para corpo malformado: converter também em 422 `invalid_request` (corpo ausente ou não-objeto incluídos).
- **`GET /api/partner/tickets/{ticketId}`:** serve ingresso de qualquer canal: `{ticketId, code, eventId, status, checkedIn}`; inexistente → 404 `{"error":"ticket_not_found"}`.
- Compras pela API usam o mesmo `purchase` da vitrine, então contam para lotação (R07), painel (F06), check-in (F06) e cancelamento (F07) sem código extra aqui.
- IDs são os strings do banco (`evt_xxxxxxxx`, `tkt_xxxxxxxx`). Respostas sempre `application/json`.

## Fora desta feature
Cadastro de parceiros ou chaves múltiplas; o painel e o check-in (F06).

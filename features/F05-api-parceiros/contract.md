# F05 — Contrato de avaliação

**Pré-requisitos:** produto no ar, `$API=http://localhost:3000`, `KEY=catraca-partner-dev-key`, `curl`, `psql`. Organizador A logado em `jarA` cria e publica um evento
E (lotação 2, `100,00`, data futura); `$E` é o id (lido de `GET /api/partner/events`).

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F05-C01 | F05-A1, F05-A4, XC-05 | `curl -si -H "X-Api-Key: $KEY" $API/api/partner/events` com E publicado e um rascunho existindo | 200 JSON; E presente com `id`, `name`, `startsAt` (ISO com deslocamento), `priceCents:10000`, `availableSeats:2`; o rascunho ausente; sem campos extras exigidos |
| F05-C02 | F05-A2 | as 3 rotas sem `X-Api-Key` e com `X-Api-Key: errada` | 401 `{"error":"unauthorized"}` em todas (6 chamadas); a 401 vem antes de 422/404 (ex.: corpo inválido sem chave → 401) |
| F05-C03 | F05-A1, F05-A6 | `curl -si -X POST -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001"}' $API/api/partner/events/$E/purchases` | 202 com `ticketId` (`tkt_…`), `code` de 8 caracteres e `status:"pending"`; `availableSeats` de E passa a 1 |
| F05-C04 | F05-A3 | corpo sem `cardNumber`; `buyerEmail:"x"`; `cardNumber:"123"`; JSON malformado; evento inexistente + corpo inválido; evento em rascunho; evento cancelado (UPDATE) | corpo inválido → 422 `invalid_request` (inclusive com evento inexistente: 422 vem antes do 404); rascunho/inexistente/cancelado com corpo válido → 404 `event_not_available` |
| F05-C05 | F05-A3, XC-06 | lotação 2: 3 compras pela API | 202, 202 e depois 409 `{"error":"sold_out"}`; vitrine do F03 mostra `Ingressos esgotados` nesse evento |
| F05-C06 | F05-A5 | `GET /api/partner/tickets/$T` do ingresso da C03, de um ingresso da vitrine (`channel='storefront'`) e de `tkt_naoexiste` | os dois primeiros 200 com `{ticketId, code, eventId, status, checkedIn:false}`; o inexistente 404 `{"error":"ticket_not_found"}` |
| F05-C07 | F05-A6, F03-A4 | rajada: `seq 30 \| xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"c{}@example.com","cardNumber":"4000000000000001"}' $API/api/partner/events/$E4/purchases \| sort \| uniq -c` em evento novo de lotação 5; repetir em outro evento novo | exatamente 5 × 202 e 25 × 409 nas duas rodadas |
| F05-C08 | XC-05 | publicar um evento novo e abrir a listagem; despublicar não existe, então: criar rascunho | evento publicado aparece; rascunho não aparece; `availableSeats` = lotação |
| F05-C09 | F05-A1 | `node --test --test-concurrency=1 "test/partner/*.test.js"` | todos passam |
| F05-C10 | XC-06 | compra pela API (conta) + `seats.available` (teste) | a compra pela API ocupa vaga lida pela vitrine e pela própria listagem |

## Mapeamento critério → itens
F05-A1 → C01, C03, C06, C09 · F05-A2 → C02 · F05-A3 → C04, C05 · F05-A4 → C01, C08 · F05-A5 → C06 · F05-A6 → C03, C07.
Cross-feature cobertos aqui: XC-05 (C01, C08), XC-06 (C05, C10).

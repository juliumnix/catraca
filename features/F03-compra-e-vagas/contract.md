# F03 — Contrato de avaliação

**Pré-requisitos:** produto no ar (`./scripts/up.sh`), `$WEB`, `curl`, `psql` (`docker compose exec -T db psql -U catraca -d catraca`). Organizador A logado em `jarA`
(`organizador.a@…`); evento criado e publicado por A via `POST /organizer/events` e `POST /organizer/events/<id>/publish` (data futura, lotação e preço indicados em cada item).
Um participante logado em `jarP` (`participante@catraca.test`). Sem F04 no ar os ingressos ficam `pending`; os itens que precisam de resolução usam o serviço
`settleTicket` nos testes (`test/purchases/`) ou, com F04 integrado, o gateway.

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F03-C01 | F03-A1 | evento lotação 3: 1 compra pendente, 1 confirmada (via `settleTicket`), 1 recusada; `seats.available` e `psql` | ocupadas 2, disponíveis 1 (recusada não conta); evento cancelado (UPDATE) → disponíveis 0 |
| F03-C02 | F03-A2 | `curl -si -b jarP -d 'cardNumber=4000000000000001' $WEB/events/<id>/buy` | 302 para `/my/tickets` em menos de 1 s (não espera gateway); o ingresso existe com `status='pending'`, `code` de 8 caracteres e `price_cents` do evento |
| F03-C03 | F03-A3, XC-06 (parte) | lotação 1: duas compras seguidas pela vitrine | a 2ª: 409 e o HTML contém `Ingressos esgotados`; `GET /` mostra `Ingressos esgotados` naquele evento |
| F03-C04 | F03-A4 | `node --test test/purchases/concurrency.test.js`; e rajada HTTP: `seq 30 \| xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -b jarP -d 'cardNumber=4000000000000001' $WEB/events/<id>/buy \| sort \| uniq -c` em evento novo com lotação 5, repetido 5 vezes em eventos novos | 5 × 302 e 25 × 409 em **cada** rodada; `select count(*) … in ('pending','confirmed')` = 5 |
| F03-C05 | F03-A5 | `test/purchases/settle.test.js`: `settleTicket(approved)` → `confirmed`; `declined` → `declined` e a vaga volta; nova chamada em ticket não pendente | só o ticket `pending` muda; chamadas repetidas não alteram |
| F03-C06 | F03-A6, XC-02 | participante recém-cadastrado compra e abre `GET /my/tickets` | linha com nome do evento, `data-status="pending"` e o código igual ao do banco; outro participante não vê esse ingresso |
| F03-C07 | F03-A7, XC-03 | compra de evento em rascunho, de evento inexistente, de evento publicado | rascunho e inexistente: 404 e nenhum ingresso criado; publicado: 302 |
| F03-C08 | F03-A8 | `cardNumber=123`, `cardNumber=40000000000000012`, vazio | 422 com `data-testid="form-error"`; `count(*)` de ingressos não muda |
| F03-C09 | XC-02 | visitante `POST /events/<id>/buy`; organizador A `POST /events/<id>/buy` | visitante 302 `/login`; organizador 403; nenhum ingresso criado |
| F03-C10 | XC-03 | publicar evento (lotação 2, `100,00`), comprar 2 ingressos, editar preço para `150,00`, ver `price_cents` dos ingressos; depois editar lotação para 1 e para 3 | ingressos mantêm `10000`; lotação 1 rejeitada (422) e 3 aceita (302) — o F02 consome `seats.occupied` do F03 |
| F03-C11 | XC-01 (parte) | participante e visitante abrem `/organizer` com F03 integrado | continuam bloqueados (sem regressão do F01/F02) |
| F03-C12 | XC-04 (parte F03) | `hooks.onTicketCreated` recebe `{ticket, cardNumber}` depois do commit (teste com assinante simulado); o cartão não aparece em `tickets` nem nos logs | assinante chamado exatamente uma vez por compra; cartão ausente do banco e dos logs |
| F03-C13 | F03-A1 | `GET /` lista só eventos publicados e não cancelados | rascunho e cancelado ausentes |

## Mapeamento critério → itens
F03-A1 → C01, C13 · F03-A2 → C02 · F03-A3 → C03 · F03-A4 → C04 · F03-A5 → C05 · F03-A6 → C06 · F03-A7 → C07 · F03-A8 → C08.
Cross-feature cobertos aqui: XC-02 (C06, C09), XC-03 (C07, C10), XC-04 parte F03 (C12), XC-06 parte da vitrine (C03).

# F07 — Contrato de avaliação

**Pré-requisitos:** produto no ar com **todas** as features integradas e o padrão do gateway (`GATEWAY_DELAY_SCALE=1`), `$WEB`, `$API`, `KEY`, `curl`, `psql`. Organizador A em `jarA`, B em `jarB`,
participante em `jarP`. Evento E3 de A: lotação 5, `50,00`, publicado, gestão `$WEB/organizer/events/$E3` aberta.

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F07-C01 | F07-A1 | `POST $WEB/organizer/events/$E3/cancel` (jarA) em evento publicado; repetir; cancelar um rascunho; tentar publicar/editar depois | primeira vez 302 e `status='cancelled'`; repetir 409; rascunho 409; edição e publicação do cancelado 409; nenhuma rota reverte (`psql` continua `cancelled`) |
| F07-C02 | F07-A2, XC-10 | comprar T5 pela API com `4000000000000003` e T6 com `4000000000000001`; esperar T6 `confirmed`; antes de 30 s cancelar E3; cronometrar | em até 10 s depois do cancelamento: T6 `refunded` e T5 `cancelled` (na prática, na mesma resposta do POST) |
| F07-C03 | F07-A3, XC-11 | continuar C02: esperar 45 s depois da compra de T5 e consultar `GET /api/partner/tickets/$T5` e `$T6` | T5 continua `cancelled` e T6 `refunded` depois que o gateway respondeu; o job de T5 está processado (`processed_at` preenchido) |
| F07-C04 | F07-A4, XC-09 | depois do cancelamento: `GET $WEB/` e `GET $API/api/partner/events` (com chave); `POST /api/partner/events/$E3/purchases` válido; `POST $WEB/events/$E3/buy` | E3 ausente da vitrine e da API; a compra pela API → 404 `{"error":"event_not_available"}`; a pela vitrine → 404 e nenhum ingresso novo |
| F07-C05 | F07-A1, XC-09 | `GET $WEB/organizer/events/$E3` (jarA) depois do cancelamento; `POST …/edit` | a gestão abre (200) mostrando `cancelled`; o formulário de edição não está disponível ou a edição devolve 409; o botão "Cancelar" não aparece |
| F07-C06 | F07-A5 | painel e check-in de E3 depois do cancelamento | painel: Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita R$ 0,00, Estornados 1; check-in do código de T6 → `Evento cancelado` |
| F07-C07 | XC-10 | em E3 cancelado com ingressos: `select status, count(*) from tickets where event_id=… group by status` | nenhum `pending` nem `confirmed`; recusados continuam `declined` |
| F07-C08 | F07-A1, XC-09 | `jarB`: `POST …/E3/cancel` em evento de A; participante e visitante idem | B: 404 e o evento de A não é cancelado; participante 403; visitante 302 `/login` |
| F07-C09 | XC-11 | `node --test --test-concurrency=1 "test/cancellation/*.test.js"` (corrida com o gateway com `GATEWAY_DELAY_SCALE` pequeno e com compras simultâneas) | todos passam; nenhum ingresso `pending`/`confirmed` em evento cancelado |

## Mapeamento critério → itens
F07-A1 → C01, C05, C08 · F07-A2 → C02 · F07-A3 → C03 · F07-A4 → C04 · F07-A5 → C06.
Cross-feature cobertos aqui: XC-09 (C04, C05, C08), XC-10 (C02, C07), XC-11 (C03, C09).

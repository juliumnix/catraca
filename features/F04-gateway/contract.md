# F04 — Contrato de avaliação

**Pré-requisitos:** produto no ar com o padrão (`GATEWAY_DELAY_SCALE=1`), `$WEB`, `curl`, `psql`, F03 integrado. Evento publicado de lotação 5 criado por A; participante
`participante@catraca.test` logado em `jarP`. Cada compra: `curl -si -b jarP -d 'cardNumber=<cartão>' $WEB/events/<id>/buy`. Estado lido com
`psql -c "select status, code from tickets order by created_at desc limit 1"`.

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F04-C01 | F04-A1, XC-04 | comprar com `4000000000000001`; medir o tempo até `status='confirmed'` (consultar a cada segundo) | `pending` na resposta; `confirmed` entre 2 e 5,5 s depois da compra, sem ação manual |
| F04-C02 | F04-A1, XC-04 | comprar com `4000000000000002`, `4000000000000009` | `pending` e depois `declined` em 2–5,5 s; vagas disponíveis voltam ao valor anterior |
| F04-C03 | F04-A1 | comprar com `4000000000000003` e `4000000000000004` e medir | `0003` vira `confirmed` entre 30 e 40,5 s; `0004` vira `declined` entre 30 e 40,5 s; antes disso continuam `pending` |
| F04-C04 | F04-A2 | tempo de resposta do `POST /events/<id>/buy` com cartão lento (`…0003`) | resposta (302) em menos de 1 s, ingresso `pending` |
| F04-C05 | F04-A3 | comprar com `…0003`, `docker compose restart app` logo depois, esperar 45 s | o ingresso fica `confirmed` mesmo depois do reinício; existe exatamente 1 linha em `payment_jobs` para ele, com `processed_at` preenchido |
| F04-C06 | F04-A4 | `grep -ri "secret\|api[_-]key" src/modules/gateway`; `cat .env.example`; subir com o padrão e comprar | nenhuma chave real exigida; o produto vende no modo simulado; `payment_jobs` não tem coluna com o cartão e `select * from tickets` não contém o número |
| F04-C07 | F04-A4 | `node --test test/gateway/` com `GATEWAY_DELAY_SCALE` pequeno | todos passam: tabela de finais, faixas de atraso, escala, `SKIP LOCKED` sem dupla liquidação |
| F04-C08 | XC-04 | ciclo completo: comprar `…0001` e `…0002` em eventos de lotação 1 | `…0001` confirma e ocupa a vaga; `…0002` recusa e a vaga volta a ficar disponível, permitindo nova compra |
| F04-C09 | XC-11 (parte F04) | worker liquida job de ticket que já não está `pending` (UPDATE direto para `cancelled`) | o job é marcado processado e o status do ingresso não muda |

## Mapeamento critério → itens
F04-A1 → C01, C02, C03 · F04-A2 → C04 · F04-A3 → C05 · F04-A4 → C06, C07.
Cross-feature cobertos aqui: XC-04 (C01, C02, C08), XC-11 parte F04 (C09).

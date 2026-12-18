# F06 — Contrato de avaliação

**Pré-requisitos:** produto no ar (F01–F04 integrados; F05 para os itens que usam a API; senão criar ingressos com o serviço nos testes), `$WEB`, `curl`, `psql`.
Organizador A em `jarA`, B em `jarB`, participante em `jarP`. Evento E1 de A: lotação 3, `100,00`, publicado. Painel: ler `data-testid="dash-…"` da página
`GET $WEB/organizer/events/$E1` (`jarA`).

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F06-C01 | F06-A1 | `POST $WEB/organizer/events/$E1/checkin` com `code=<C1>` (ingresso confirmado de E1), depois de novo, depois um ingresso pendente, depois `ZZZZZZZZ` | `Entrada liberada`; `Ingresso já utilizado`; `Ingresso não confirmado`; `Ingresso inválido para este evento` — cada um em `data-testid="checkin-message"` (HTTP 200) |
| F06-C02 | F06-A1, F06-A2 | código de um ingresso confirmado de **outro evento** (E2) no check-in de E1 | `Ingresso inválido para este evento` e o ingresso de E2 **não** é marcado (`checked_in` continua false) |
| F06-C03 | F06-A1, F07-A5 | evento cancelado (UPDATE) e ingresso confirmado: check-in | `Evento cancelado` (tem precedência sobre "não confirmado" e "já utilizado") |
| F06-C04 | F06-A2 | check-in de ingresso `pending`, `declined`, `cancelled`, `refunded` | os quatro respondem `Ingresso não confirmado` e nenhum é marcado |
| F06-C05 | F06-A3 | evento de lotação 3, preço `100,00`; ingresso A confirmado; mudar o preço para `150,00`; ingresso B confirmado e com check-in; ingresso C pendente; ingresso D recusado; ingresso E estornado (UPDATE direto); ler o painel | Confirmados 2 (A e B), Pendentes 1, Check-ins 1, Vagas disponíveis 0 (3 − 1 pendente − 2 confirmados), Receita `R$ 250,00` (100 + 150, o preço de cada compra), Estornados 1 |
| F06-C06 | F06-A3, F06-A4, XC-08 | 1 ingresso pela vitrine e 1 pela API em E1, ambos confirmados; painel antes e depois | os dois contam em Confirmados, Receita e Vagas; ambos fazem check-in com `Entrada liberada` |
| F06-C07 | F06-A5, XC-07 | `jarB`: `POST …/E1/checkin` e `GET …/E1`; participante e visitante | 404 sem nome nem números de E1; participante 403; visitante 302 `/login`; nenhum ingresso é marcado |
| F06-C08 | XC-07 | o dono abre a gestão de E1 | painel e campo de check-in presentes na página de gestão do F02 (`/organizer/events/<id>`) |
| F06-C09 | F06-A1 | dois `POST` simultâneos de check-in do mesmo código confirmado (`xargs -P 2`) | exatamente uma resposta `Entrada liberada` e uma `Ingresso já utilizado`; `checked_in` true |
| F06-C10 | F06-A3 | `node --test --test-concurrency=1 "test/checkin/*.test.js"` | todos passam (cálculo do painel, formatação, 5 mensagens) |

## Mapeamento critério → itens
F06-A1 → C01, C02, C03, C09 · F06-A2 → C02, C04 · F06-A3 → C05, C06, C10 · F06-A4 → C06 · F06-A5 → C07.
Cross-feature cobertos aqui: XC-07 (C07, C08), XC-08 (C06).

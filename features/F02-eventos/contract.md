# F02 — Contrato de avaliação

**Pré-requisitos:** produto no ar (`./scripts/up.sh`), `$WEB=http://localhost:3000`, `curl`, `psql` via `docker compose exec -T db psql -U catraca -d catraca`.
Login do organizador A: `curl -c jarA -d 'email=organizador.a@catraca.test&password=Catraca#2026' $WEB/login` (B: `jarB`, `organizador.b@…`).
Datas: use `startsAt` com pelo menos 1 dia de folga no futuro (ex.: `2027-01-20T21:00`).

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F02-C01 | F02-A1 | `POST /organizer/events` com todos os campos válidos (lotação 2, preço `100,00`) logado como A | 302 para a gestão do novo evento; `psql` mostra `status='draft'`, `capacity=2`, `price_cents=10000` |
| F02-C02 | F02-A1 | criar com lotação `0`, `-3`, `abc`, preço `0`, `-1`, nome vazio | cada um responde 422 com `data-testid="form-error"` e nada é inserido |
| F02-C03 | F02-A2 | criar com `startsAt` de ontem; criar válido e editar `startsAt` para ontem | criação e edição respondem 422 |
| F02-C04 | F02-A3 | com `seats.occupied` simulado = 2 (teste automatizado `test/events/capacity.test.js`) e, depois de F03, com 2 ingressos reais: editar lotação para 1; depois para 3 | 1 rejeitado (422); 3 aceito (302) |
| F02-C05 | F02-A4 | editar o preço de `100,00` para `150,00` em evento publicado (teste automatizado) | `events.price_cents=15000`; nenhum outro dado do evento muda |
| F02-C06 | F02-A5 | evento em rascunho: `ctx.services.events.listPublished()` (teste) e, depois de F03, `GET /`; publicar via `POST …/publish`; repetir | rascunho ausente; depois de publicar presente; publicar de novo continua 302/200 sem erro; publicar um `cancelled` (UPDATE direto) responde 409 |
| F02-C07 | F02-A6 | `GET /organizer/events/:id` logado como o dono | 200 com nome, status e formulário de edição, no endereço `/organizer/events/<id>` |
| F02-C08 | F02-A7, XC-01 | logado como B: `GET /organizer` e `GET /organizer/events/<idDeA>` | a lista de B não contém o evento de A; a gestão responde 404 e o HTML **não** contém o nome do evento de A |
| F02-C09 | F02-A7, XC-01 | visitante `GET /organizer`; participante da seed `GET /organizer` e `GET /organizer/events/<idDeA>` | visitante: 302 `/login`; participante: 403; nenhum dado de evento no corpo |
| F02-C10 | F02-A1 | evento `cancelled` (via `UPDATE events SET status='cancelled'`): `POST …/edit` | 409 e o evento não muda |
| F02-C11 | XC-01 (F02) | fluxo A: login com a seed, criar evento, ver na própria lista | funciona; participante e visitante bloqueados (C09) |
| F02-C12 | XC-07 (parte F02) | `GET /organizer/events/:id` renderiza o ponto de extensão `ctx.ui.managementSections` (teste registra uma seção de teste e a vê na página do dono, não na do outro) | seção presente só para o dono |

## Mapeamento critério → itens
F02-A1 → C01, C02, C10 · F02-A2 → C03 · F02-A3 → C04 · F02-A4 → C05 · F02-A5 → C06 · F02-A6 → C07 · F02-A7 → C08, C09.
Cross-feature cobertos aqui: XC-01 (C08, C09, C11), XC-07 parte da gestão (C12), XC-03 parte da edição (C04, C05).

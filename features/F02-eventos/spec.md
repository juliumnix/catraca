# F02 — Eventos e gestão

**Critérios do PRD:** F02-A1 … F02-A7 · **Wave:** 2 · **Módulo:** `src/modules/events` · **Migrações:** `migrations/0100…0199`

## Decisões técnicas
- Tabela `events` de `docs/arquitetura.md`; id `evt_` + 8 caracteres base36 aleatórios (tentativa de reinserção em colisão).
- **Validação** (422 + `data-testid="form-error"` na própria página): nome e local não vazios; `capacity` inteiro ≥ 1; `price` em reais com vírgula ou ponto,
  convertido para centavos inteiros, > 0; `startsAt` válido e **estritamente no futuro**, ao criar e ao editar (R01).
- **Status:** nasce `draft`. `POST …/publish`: `draft → published` (publicar de novo é idempotente; publicar `cancelled` → 409).
- **Edição** (`POST …/edit`) vale em `draft` e `published`; em `cancelled` → 409 "Evento cancelado não pode ser editado" (o cancelamento em si é do F07;
  aqui só se respeita o status).
- **Lotação (R03):** `capacity >= occupied`, onde `occupied = await ctx.services.seats?.occupied(id) ?? 0` (late-bound: o serviço é do F03).
  Aumentar é sempre aceito.
- **Preço (R03):** o evento guarda o preço atual; o ingresso copia o preço na compra (F03), então editar o preço só afeta compras futuras.
- **Acesso (R13):** todas as rotas `/organizer*` usam `requireRole('organizer')`. `getOwned(id, userId)` devolve `null` para evento de outro organizador, e a
  rota responde **404 sem nenhum dado do evento**.
- **Página de gestão** `GET /organizer/events/:id` (R04): cabeçalho com nome, status e dados; formulário de edição; botão de publicar (se rascunho); e
  depois as seções de `ctx.ui.managementSections` (F06 painel/check-in e F07 cancelamento se plugam aqui, na ordem de registro).
- `GET /organizer`: tabela só com os eventos do organizador logado, link para a gestão; `GET /organizer/events/new` + `POST /organizer/events` criam.
- **Serviço** `ctx.services.events`: `get`, `listPublished` (publicados, não cancelados, ordenados por início), `getOwned`, `update`.

## Fora desta feature
Cancelar (F07), vitrine pública (F03), compras (F03), painel e check-in (F06).

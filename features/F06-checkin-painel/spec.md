# F06 — Check-in e painel

**Critérios do PRD:** F06-A1 … F06-A5 · **Wave:** 4 (paralela com F04 e F05) · **Módulo:** `src/modules/checkin` · **Migrações:** `migrations/0500…0599` (nenhuma prevista; usa `tickets.checked_in`)

## Decisões técnicas
- **Plug na gestão:** em `register`, `ctx.ui.managementSections.push(...)` com duas seções, painel e check-in, renderizadas na página de gestão do F02. O F06 **não** cria rota de página
  própria para a gestão; só `POST /organizer/events/:id/checkin`.
- **Check-in (R10)** — `POST /organizer/events/:id/checkin`, campo `code`, `requireRole('organizer')` + dono do evento (`events.getOwned`; senão 404 sem dados). Em **uma
  transação** (`SELECT … FOR UPDATE` no ingresso quando encontrado), a **primeira situação verdadeira**, nesta ordem, define a mensagem:
  1. código não existe, ou o ingresso é de outro evento → `Ingresso inválido para este evento`;
  2. evento `cancelled` → `Evento cancelado`;
  3. ingresso com status diferente de `confirmed` → `Ingresso não confirmado`;
  4. ingresso com `checked_in = true` → `Ingresso já utilizado`;
  5. senão marca `checked_in = true` e responde `Entrada liberada`.
  A mensagem aparece em `data-testid="checkin-message"` na página de gestão re-renderizada (200). O código é comparado sem diferenciar maiúsculas e com `trim`.
  **Atenção:** um ingresso de outro evento nunca é marcado, e código inexistente não revela se existe em outro evento.
- **Painel (R12):** calculado a cada renderização, contando vitrine e API (todos os canais):
  `Confirmados` = `status='confirmed'` (inclui `checked_in`); `Pendentes` = `pending`; `Check-ins` = `confirmed AND checked_in`; `Vagas disponíveis` = `seats.available`; `Receita` = soma de
  `price_cents` dos `confirmed` (preço vigente em cada compra) formatada `R$ 350,00`; `Estornados` = `refunded`. Marcadores: `dash-confirmed`, `dash-pending`, `dash-checkins`,
  `dash-available`, `dash-revenue`, `dash-refunded`.
- **Evento cancelado:** o campo de check-in pode continuar visível; a mensagem sai da lista acima (regra 2).
- **Sem estado novo:** tudo é derivado de `tickets` e `events`.

## Fora desta feature
O cancelamento e a mudança de status dos ingressos (F07), a página de gestão em si (F02).

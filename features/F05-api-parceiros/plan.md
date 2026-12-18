# F05 — Plano

1. **Autenticação** `auth.js`: hook com comparação em tempo constante; teste das 3 rotas sem chave e com chave errada (401 `unauthorized`).
2. **Eventos** `GET /api/partner/events` com mapeamento e ISO 8601 com deslocamento; teste: rascunho ausente, publicado presente, `availableSeats` correto.
3. **Compra** `POST …/purchases` com a ordem dos erros (422 → 404 → 409) e o 202; teste de cada ramo, incluindo corpo malformado e cartão com 15/17 dígitos.
4. **Consulta** `GET …/tickets/:id` e o 404 `ticket_not_found`.
5. **Integração entre canais:** teste de que uma compra pela API ocupa vaga vista pela vitrine (`seats.available`) e é lida pela consulta.
6. **Concorrência pela API:** teste/script que dispara 30 compras paralelas em evento novo de lotação 5 (repetido em 5 eventos) e confere 5 × 202 e 25 × 409.
7. `./scripts/gates.sh`; PR da branch `feature/F05-api-parceiros`; **sem** relatório.

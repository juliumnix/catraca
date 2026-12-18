# Regras do brief (R01–R13)

Resumo fiel das regras do desafio, para o PRD, os contratos e os agentes rastrearem.

**Status do ingresso** (API → rótulo): `pending` pendente · `confirmed` confirmado · `declined` recusado · `cancelled` cancelado
(estava pendente quando o evento foi cancelado) · `refunded` estornado (estava confirmado quando o evento foi cancelado).
Check-in não é status: é o campo `checkedIn`.

| Regra | Resumo |
|---|---|
| R01 | Evento: nome, início (data e hora), local, lotação (inteiro ≥ 1), preço (R$ > 0). Início no futuro, ao criar e ao editar. |
| R02 | Todo evento nasce rascunho. Só publicado e não cancelado aparece na vitrine e na listagem da API e aceita compra. |
| R03 | Lotação nunca menor que as vagas ocupadas. Mudança de preço vale só para compras posteriores. |
| R04 | Cada evento tem página de gestão com URL própria: editar, publicar, cancelar, check-in e painel. |
| R05 | Ocupadas = pendentes + confirmados. Disponíveis = lotação − ocupadas; evento cancelado = 0. |
| R06 | Compra de um ingresso (participante na vitrine ou parceiro na API). Nasce pendente, ocupa vaga, resposta sem esperar o gateway. |
| R07 | Sem vaga: vitrine mostra `Ingressos esgotados`, API responde `sold_out`. Ocupadas nunca passam da lotação, nem com compras simultâneas. |
| R08 | Gateway aprova → confirmado. Gateway recusa → recusado e a vaga é liberada. |
| R09 | Código único por ingresso, usado no check-in. "Meus ingressos" mostra evento, status e código. |
| R10 | Check-in na página de gestão, primeira situação verdadeira: `Ingresso inválido para este evento` · `Evento cancelado` · `Ingresso não confirmado` · `Ingresso já utilizado` · `Entrada liberada`. |
| R11 | Cancelar evento publicado é irreversível: sai da vitrine e da API, não vende, não edita, não republica. Em até 10 s confirmados→estornados e pendentes→cancelados; resposta tardia do gateway não muda nada. |
| R12 | Painel (vitrine + API): Confirmados (inclui os com check-in), Pendentes, Check-ins, Vagas disponíveis, Receita (soma do valor pago pelos confirmados, preço vigente na compra), Estornados. |
| R13 | Cada organizador só vê e opera os próprios eventos, inclusive por URL direta; participante e visitante não acessam a área de organizador. |

**Gateway simulado** (pelo final do cartão de 16 dígitos): 0001 aprova em 2–5 s · 0002 recusa em 2–5 s · 0003 aprova em 30–40 s ·
0004 recusa em 30–40 s · qualquer outro final recusa em 2–5 s. Cartão fora de 16 dígitos: compra rejeitada antes de criar o ingresso.

**API de parceiros** (`X-Api-Key`; sem chave ou inválida: 401 `{"error":"unauthorized"}`): `GET /api/partner/events` ·
`POST /api/partner/events/{id}/purchases` (202 `{ticketId, code, status:"pending"}`; erros em ordem: 422 `invalid_request`,
404 `event_not_available`, 409 `sold_out`) · `GET /api/partner/tickets/{id}` (200 `{ticketId, code, eventId, status, checkedIn}`;
404 `ticket_not_found`).

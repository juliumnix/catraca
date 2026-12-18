# F01 — Fundação: contas, sessões, papéis, seed

**Critérios do PRD:** F01-A1 … F01-A5 · **Wave:** 1 · **Pasta do módulo:** `src/modules/accounts` · **Migrações:** `migrations/0001…0099`

## Objetivo
Dar a todas as features usuários, sessões e papéis, o layout comum das páginas e uma seed idempotente. É a única feature que os outros
módulos usam sem condição.

## Decisões técnicas
- **Senha:** `crypto.scrypt` (sem dependência nativa), sal aleatório por usuário, formato `scrypt$<salt-hex>$<hash-hex>`; comparação com `timingSafeEqual`.
- **Sessão:** cookie `sid` (HttpOnly, SameSite=Lax, Path=/) com id aleatório de 32 bytes em hex; linha em `sessions` com `expires_at` (`SESSION_TTL_HOURS`). Logout apaga a linha e o cookie.
- **E-mail:** normalizado em minúsculas; índice único em `lower(email)`. Repetido → 409 com `data-testid="form-error"`.
- **Cadastro** só cria `participant`: o campo `role` do formulário é ignorado e não existe rota de cadastro de organizador (R13).
- **`requireRole(role)`:** visitante → 302 `/login`; usuário logado com outro papel → 403 (texto "Acesso negado").
- **Seed:** `INSERT … ON CONFLICT (lower(email)) DO NOTHING` das 3 contas de `docs/arquitetura.md`, executada em toda subida.
- **Layout:** `ctx.ui.layout({title,user,body})` com barra de navegação: Início, e conforme o papel Entrar/Cadastrar, Meus ingressos, Área do organizador, Sair.
- **`GET /me`:** visitante → 302 `/login`; logado → JSON `{id,name,email,role}`. Serve de rota protegida verificável.
- **`GET /health`:** `{"status":"ok"}` já existe no núcleo (`src/app.js`, parte do harness, usado pelo healthcheck do compose); o F01 não o remove nem o move.

## Interfaces providas
`ctx.services.accounts` e `ctx.ui.layout` como descritos em `docs/arquitetura.md`; tabelas `users` e `sessions`; `seed(ctx)` exportada pelo módulo `accounts`
(o `src/server.js` a chama depois das migrações).

## Fora desta feature
Qualquer página de evento, compra ou organizador (F02+). Recuperação de senha, e-mail de confirmação.

# F01 — Contrato de avaliação

**Pré-requisitos:** Docker; produto no ar com `./scripts/up.sh` (`$WEB=http://localhost:3000`); `curl`; acesso ao banco com
`docker compose exec -T db psql -U catraca -d catraca`. Cada item é verificado por comando ou efeito observável; o relatório traz a
evidência (saída, status HTTP).

| Item | Critérios | Verificação | Resultado esperado |
|---|---|---|---|
| F01-C01 | F01-A1 | `curl -si -d 'name=Ana&email=ana.c01@x.test&password=Segredo#123' $WEB/register`; depois `psql -c "select password_hash from users where email='ana.c01@x.test'"` | 302 com `Set-Cookie: sid`; o hash começa com `scrypt$` e não contém a senha |
| F01-C02 | F01-A1 | repetir o cadastro com o mesmo e-mail em maiúsculas (`ANA.C01@X.TEST`) | 409 e `data-testid="form-error"` no HTML; `select count(*) … lower(email)=…` continua 1 |
| F01-C03 | F01-A2 | `curl -si -c jar -d 'email=ana.c01@x.test&password=Segredo#123' $WEB/login`; `curl -s -b jar $WEB/me`; `curl -si -b jar -X POST $WEB/logout`; `curl -si -b jar $WEB/me` | login 302 com cookie; `/me` devolve JSON com `role":"participant"`; depois do logout `/me` dá 302 para `/login` |
| F01-C04 | F01-A2 | `curl -si $WEB/me` sem cookie | 302 com `Location: /login` |
| F01-C05 | F01-A2 | login com senha errada | não cria sessão (sem `Set-Cookie: sid`), responde 401 com `data-testid="form-error"` |
| F01-C06 | F01-A3 | `node --test test/accounts/require-role.test.js` (via `./scripts/gates.sh`) | visitante 302 `/login`; participante 403; organizador passa |
| F01-C07 | F01-A4 | `psql -c "select email, role from users order by email"`; `docker compose restart app`; repetir | exatamente `organizador.a@…`, `organizador.b@…` (organizer) e `participante@…` (participant); mesma contagem (3) depois do reinício, sem erro no log |
| F01-C08 | F01-A4 | login com cada uma das 3 contas da seed (`Catraca#2026`) | as três recebem 302 com cookie e `/me` mostra o papel certo |
| F01-C09 | F01-A5 | `curl -si -d 'name=X&email=x.c09@x.test&password=Segredo#123&role=organizer' $WEB/register`; `curl -si $WEB/register/organizer`; `curl -si $WEB/organizer/register` | o usuário criado tem `role='participant'`; as duas rotas inexistentes dão 404 |
| F01-C10 | F01-A1, F01-A4 | `GET /health` depois da seed e com o módulo `accounts` carregado; `docker compose ps` | 200 `{"status":"ok"}`; o `app` está `healthy` (a subida não quebrou) |
| F01-C11 | XC-01 (parte F01) | `node --test --test-concurrency=1 "test/accounts/*.test.js"` | todos passam: o serviço `requireRole('organizer')` é o mesmo que o F02 usa na área do organizador |
| F01-C12 | XC-02 (parte F01) | cadastrar participante novo e chamar `/me` com a sessão | JSON com o e-mail novo (o mesmo usuário que o F03 vai ler em `currentUser`) |

## Mapeamento critério → itens
F01-A1 → C01, C02, C10 · F01-A2 → C03, C04, C05 · F01-A3 → C06, C11 · F01-A4 → C07, C08 · F01-A5 → C09.
Cross-feature cobertos aqui: XC-01 (C11), XC-02 (C12).

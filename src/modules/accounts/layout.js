export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function nav(user) {
  const links = ['<a href="/" data-testid="nav-home">Início</a>'];
  if (!user) {
    links.push('<a href="/login" data-testid="nav-login">Entrar</a>');
    links.push('<a href="/register" data-testid="nav-register">Cadastrar</a>');
  } else {
    if (user.role === 'participant') links.push('<a href="/my/tickets" data-testid="nav-tickets">Meus ingressos</a>');
    if (user.role === 'organizer') links.push('<a href="/organizer" data-testid="nav-organizer">Área do organizador</a>');
    links.push(`<span data-testid="nav-user">${escapeHtml(user.name)}</span>`);
    links.push(
      '<form method="post" action="/logout" style="display:inline"><button type="submit" data-testid="nav-logout">Sair</button></form>',
    );
  }
  return `<nav data-testid="nav">${links.join(' ')}</nav>`;
}

// ctx.ui.layout({title, user, body}) → html. `body` já é HTML (quem chama escapa o conteúdo variável).
export function layout({ title, user = null, body = '' }) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Catraca</title>
</head>
<body>
<header>${nav(user)}</header>
<main>
${body}
</main>
</body>
</html>`;
}

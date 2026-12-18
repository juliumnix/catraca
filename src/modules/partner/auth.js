import crypto from 'node:crypto';

// F05-A2: autenticação por X-Api-Key. A chave vem de ctx.config.partnerApiKey (PARTNER_API_KEY), lida em tempo de requisição.
// A comparação é em tempo constante: os dois lados passam por SHA-256 (tamanho fixo) e vão para timingSafeEqual,
// então nem o conteúdo nem o tamanho da chave informada vazam pelo tempo de resposta.
const digest = (value) => crypto.createHash('sha256').update(value, 'utf8').digest();

export function apiKeyMatches(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || expected === '') return false;
  return crypto.timingSafeEqual(digest(provided), digest(expected));
}

// Hook `onRequest` do prefixo /api/partner. Roda ANTES de ler o corpo e de validar qualquer coisa, para que a 401
// vença a 422/404 (corpo inválido sem chave → 401). Sem chave ou com chave errada: 401 {"error":"unauthorized"}.
export function createAuthHook(ctx) {
  return async function requirePartnerKey(request, reply) {
    if (!apiKeyMatches(request.headers['x-api-key'], ctx.config.partnerApiKey)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  };
}

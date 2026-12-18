import { createAuthHook } from './auth.js';
import { registerRoutes } from './routes.js';

export const name = 'partner';

// API de parceiros (F05): GET /api/partner/events, POST /api/partner/events/:id/purchases, GET /api/partner/tickets/:id.
// Não registra serviço nenhum. ctx.services.events, .seats e .purchases (F02/F03) são lidos em tempo de requisição, nunca aqui.
export function register(app, ctx) {
  // Plugin encapsulado: o hook de autenticação e o tratamento de erros valem só para o prefixo /api/partner.
  app.register(
    async (scope) => {
      scope.addHook('onRequest', createAuthHook(ctx));
      registerRoutes(scope, ctx);
      // Rota ou método desconhecido sob /api/partner: o onRequest acima também vale para o 404 do escopo,
      // então sem chave vem 401; com chave, 404 JSON (e não o 404/400 padrão do Fastify).
      scope.setNotFoundHandler((request, reply) => reply.code(404).send({ error: 'not_found' }));
    },
    { prefix: '/api/partner' },
  );
}

export default { name, register };

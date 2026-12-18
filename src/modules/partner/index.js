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
    },
    { prefix: '/api/partner' },
  );
}

export default { name, register };

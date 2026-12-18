import { createEventsService } from './service.js';
import { registerRoutes } from './routes.js';

export const name = 'events';

// Registra ctx.services.events e as rotas /organizer*. ctx.services.accounts (F01) e ctx.services.seats (F03) são lidos em
// tempo de requisição, nunca aqui. `seats` é do F03: este módulo não o registra; sem ele, as vagas ocupadas valem 0 (spec F02).
export function register(app, ctx) {
  ctx.services.events = createEventsService(ctx);
  registerRoutes(app, ctx);
}

export default { name, register };

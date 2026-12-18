import { createPurchasesService } from './purchases.js';
import { registerRoutes } from './routes.js';

export const name = 'purchases';

// Registra ctx.services.purchases e ctx.services.seats (consumido pelo F02 e pelo F05) e as rotas da vitrine.
// ctx.services.accounts e ctx.services.events são lidos em tempo de requisição, nunca aqui.
export function register(app, ctx) {
  const purchases = createPurchasesService(ctx);
  const { seats, ...service } = purchases;
  ctx.services.seats = seats;
  ctx.services.purchases = service;
  registerRoutes(app, ctx);
}

export default { name, register };

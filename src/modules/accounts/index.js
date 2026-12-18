import { createAccountsService } from './service.js';
import { layout } from './layout.js';
import { registerRoutes } from './routes.js';
import { seedAccounts } from './seed.js';

export const name = 'accounts';

export function register(app, ctx) {
  ctx.services.accounts = createAccountsService(ctx);
  ctx.ui.layout = layout; // substitui o layout mínimo do núcleo; os outros módulos leem em tempo de requisição
  registerRoutes(app, ctx);
}

export async function seed(ctx) {
  await seedAccounts(ctx);
}

export default { name, register, seed };

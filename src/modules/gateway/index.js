import { outcomeFor, pickDelayMs } from './rules.js';
import { createWorker } from './worker.js';

export const name = 'gateway';

const workers = new WeakMap(); // ctx → worker (um por app; vários apps no mesmo processo nos testes)

// Agenda a resposta do gateway (R08). O cartão é reduzido ao desfecho decidido AQUI: só `approved`/`declined` e o `due_at` vão ao banco.
function createGatewayService(ctx) {
  async function submit(ticketId, cardNumber) {
    const { outcome, minMs, maxMs } = outcomeFor(cardNumber);
    const delayMs = pickDelayMs({ minMs, maxMs }, ctx.config.gatewayDelayScale);
    await ctx.db.query(
      `INSERT INTO payment_jobs (ticket_id, outcome, due_at)
       VALUES ($1, $2, now() + ($3::double precision * interval '1 millisecond'))
       ON CONFLICT (ticket_id) DO NOTHING`,
      [ticketId, outcome, delayMs],
    );
  }
  return { submit, outcomeFor };
}

// Sem chave real e sem rede: o gateway é local. Reage ao ingresso criado (hook do núcleo), então vitrine e API de parceiros
// ganham o mesmo comportamento sem código extra. `ctx.services.purchases` só é lido em tempo de uso.
export function register(app, ctx) {
  const gateway = createGatewayService(ctx);
  ctx.services.gateway = gateway;
  workers.set(ctx, createWorker(ctx, { log: app.log }));
  ctx.hooks.onTicketCreated(({ ticket, cardNumber }) => gateway.submit(ticket.id, cardNumber));
}

export function start(ctx) {
  workers.get(ctx)?.start();
}

export async function stop(ctx) {
  await workers.get(ctx)?.stop();
}

export default { name, register, start, stop };

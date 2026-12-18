// Worker do gateway (R08, F04-A2/A3): liquida os jobs vencidos de `payment_jobs`.
// `FOR UPDATE SKIP LOCKED` garante que dois workers (ou dois processos) nunca peguem o mesmo job; quem muda o ingresso é
// só `purchases.settleTicket`, lido de `ctx.services` a cada uso (nunca no registro) e que só age em ingresso `pending`.
const BATCH = 20;

export function createWorker(ctx, { intervalMs = 250, log = console } = {}) {
  const { db } = ctx;
  let timer = null;
  let running = null; // promessa do ciclo em andamento (um ciclo por vez neste processo)
  let stopped = true;

  // Um ciclo: devolve quantos jobs foram processados. Exposto para os testes.
  async function tick() {
    return db.withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT id, ticket_id, outcome FROM payment_jobs
         WHERE processed_at IS NULL AND due_at <= now()
         ORDER BY due_at, id
         FOR UPDATE SKIP LOCKED LIMIT ${BATCH}`,
      );
      let done = 0;
      for (const job of rows) {
        try {
          await ctx.services.purchases.settleTicket(job.ticket_id, job.outcome);
        } catch (err) {
          // Falha ao liquidar não perde o job: fica sem `processed_at` e volta no próximo ciclo.
          log.error?.(`gateway: falha ao liquidar o ingresso ${job.ticket_id}: ${err?.message}`);
          continue;
        }
        await client.query('UPDATE payment_jobs SET processed_at = now() WHERE id = $1', [job.id]);
        done++;
      }
      return done;
    });
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(async () => {
      timer = null;
      running = tick().catch((err) => log.error?.(`gateway: ciclo do worker falhou: ${err?.message}`));
      await running;
      running = null;
      schedule();
    }, intervalMs);
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    schedule();
  }

  // Para o laço e espera o ciclo em andamento terminar (o banco pode fechar logo depois).
  async function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (running) await running;
  }

  return { start, stop, tick };
}

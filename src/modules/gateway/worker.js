// Worker do gateway (R08, F04-A2/A3): liquida os jobs vencidos de `payment_jobs`.
// `FOR UPDATE SKIP LOCKED` garante que dois workers (ou dois processos) nunca peguem o mesmo job; quem muda o ingresso é
// só `purchases.settleTicket`, lido de `ctx.services` a cada uso (nunca no registro) e que só age em ingresso `pending`.
const BATCH = 20;
const ORPHAN_GRACE_MS = 30_000; // carência padrão do reconciliador (`ctx.config.gatewayOrphanGraceMs` a sobrepõe)
const RECONCILE_MAX_EVERY_MS = 5_000;
const MAX_SWEEPS = 10; // até 10 lotes (200 órfãos) por chamada de reconcile(); sobrando, o ciclo seguinte continua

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

  // Carência lida a CADA ciclo (os testes a baixam em `ctx.config`); valor inválido cai no padrão.
  const graceMs = () => {
    const v = ctx.config?.gatewayOrphanGraceMs;
    return Number.isFinite(v) && v >= 0 ? v : ORPHAN_GRACE_MS;
  };

  // Reconciliador (R07/R08, F04-C10): ingresso `pending` SEM linha em `payment_jobs` e mais velho que a carência é órfão (o processo
  // morreu entre o commit da compra e a inserção do job). O cartão nunca foi gravado, então a única saída segura é recusar
  // (`declined`), o que devolve a vaga. Quem muda o ingresso é só `settleTicket` (`UPDATE … WHERE status = 'pending'`, idempotente);
  // ingresso com job, processado ou não, nunca entra na consulta. Tempo sempre pelo relógio do banco (`now()`).
  // O advisory lock (de transação) deixa um só worker reconciliar por vez; ele não toca nas linhas de `tickets`, então o
  // `settleTicket` (outra conexão) não trava contra a própria consulta. Devolve quantos ingressos foram recusados.
  let reconcileMore = false;
  async function reconcile() {
    return db.withTx(async (client) => {
      const { rows: lock } = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok', ['gateway.reconcile']);
      if (!lock[0].ok) return 0;
      let declined = 0;
      // Repete a varredura enquanto o lote vier cheio (drena muitos órfãos de uma vez), com teto de iterações por chamada
      // para não monopolizar o banco; se o teto for atingido, `reconcileMore` pede nova varredura já no próximo ciclo.
      reconcileMore = false;
      for (let i = 0; i < MAX_SWEEPS; i++) {
        const { rows } = await client.query(
          `SELECT t.id FROM tickets t
           WHERE t.status = 'pending'
             AND t.created_at <= now() - ($1::double precision * interval '1 millisecond')
             AND NOT EXISTS (SELECT 1 FROM payment_jobs j WHERE j.ticket_id = t.id)
           ORDER BY t.created_at, t.id
           LIMIT ${BATCH}`,
          [graceMs()],
        );
        let settled = 0; // sem exceção (recusados ou já resolvidos por outro worker): saem da consulta seguinte
        for (const { id } of rows) {
          try {
            if (await ctx.services.purchases.settleTicket(id, 'declined')) {
              declined++;
              log.warn?.(`gateway: ingresso ${id} pendente sem job de pagamento (órfão) foi recusado e a vaga liberada`);
            }
            settled++;
          } catch (err) {
            log.error?.(`gateway: falha ao recusar o ingresso órfão ${id}: ${err?.message}`);
          }
        }
        if (rows.length < BATCH || settled === 0) break; // lote não cheio = acabou; sem progresso = não insistir em falhas
        if (i === MAX_SWEEPS - 1) reconcileMore = true;
      }
      return declined;
    });
  }

  // A varredura não precisa rodar a cada 250 ms: no máximo a cada metade da carência (teto de 5 s).
  let lastReconcile = 0;
  async function cycle() {
    await tick();
    const every = Math.min(RECONCILE_MAX_EVERY_MS, graceMs() / 2);
    if (!reconcileMore && Date.now() - lastReconcile < every) return;
    lastReconcile = Date.now();
    await reconcile().catch((err) => log.error?.(`gateway: reconciliação de órfãos falhou: ${err?.message}`));
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(async () => {
      timer = null;
      running = cycle().catch((err) => log.error?.(`gateway: ciclo do worker falhou: ${err?.message}`));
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

  return { start, stop, tick, reconcile };
}

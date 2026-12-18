import pg from 'pg';

// Tamanho do pool pensado para 30 compras simultâneas + worker do gateway.
export function createDb(databaseUrl, { max = 40 } = {}) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max });

  async function withTx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // a conexão já caiu; o erro original é o que importa
      }
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    pool,
    query: (...args) => pool.query(...args),
    withTx,
    close: () => pool.end(),
  };
}

export async function waitForDb(db, { attempts = 40, delayMs = 500 } = {}) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      await db.query('SELECT 1');
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error(`banco indisponível: ${lastError?.message}`);
}

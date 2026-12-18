import pg from 'pg';
import { createLogger } from '../logger.js';

const log = createLogger('db');

/** Pool PostgreSQL: la connessione si configura con le variabili standard PGHOST, PGUSER, ... */
export function createPool(): pg.Pool {
  const pool = new pg.Pool({
    max: 5,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'kilowatto',
  });
  pool.on('error', (err) => log.warnThrottled('pool', 'errore di connessione al DB', err));
  return pool;
}

/** Attende che il DB risponda (all'avvio il container TimescaleDB può essere ancora in partenza). */
export async function waitForDb(pool: pg.Pool, timeoutMs = 120_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (Date.now() - start > timeoutMs) throw err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

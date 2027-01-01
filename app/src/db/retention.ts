/** Cancellazione automatica degli eventi vecchi di una metrica (es. le app usate sulla TV). */
import type pg from 'pg';
import { createLogger } from '../logger.js';

const log = createLogger('retention');

export async function pruneEvents(pool: pg.Pool, metricId: number, days: number): Promise<void> {
  try {
    const res = await pool.query('DELETE FROM event WHERE metric_id = $1 AND time < now() - make_interval(days => $2::int)', [metricId, days]);
    if (res.rowCount) log.info(`cancellati ${res.rowCount} eventi più vecchi di ${days} giorni`);
  } catch (err) {
    log.error('cancellazione degli eventi vecchi fallita', err);
  }
}

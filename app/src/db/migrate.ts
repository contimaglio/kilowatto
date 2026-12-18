/**
 * Runner delle migrazioni: esegue in ordine i file app/migrations/NNN_*.sql non ancora applicati.
 * Un file che inizia con "-- no-transaction" viene eseguito un'istruzione alla volta, fuori
 * transazione (necessario per le continuous aggregate).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type pg from 'pg';
import { createLogger } from '../logger.js';

const log = createLogger('migrate');

export function migrationsDir(): string {
  // src/db/migrate.ts e dist/db/migrate.js stanno entrambi due livelli sotto app/
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');
}

/** Divide uno script SQL in istruzioni (separatore: ";" a fine riga). Niente funzioni plpgsql qui. */
export function splitStatements(sql: string): string[] {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) =>
      s
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter((s) => s.length > 0);
}

export async function runMigrations(pool: pg.Pool, dir = migrationsDir()): Promise<string[]> {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const applied = new Set(
    (await pool.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
  );
  const files = readdirSync(dir)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();
  const done: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(dir, file), 'utf8');
    const noTx = sql.trimStart().startsWith('-- no-transaction');
    log.info(`applico ${file}`);
    if (noTx) {
      for (const stmt of splitStatements(sql)) await pool.query(stmt);
      await pool.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    } else {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`migrazione ${file} fallita: ${(err as Error).message}`);
      } finally {
        client.release();
      }
    }
    done.push(file);
  }
  return done;
}

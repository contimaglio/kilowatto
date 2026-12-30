/**
 * Backup giornaliero (spec §7) in una cartella dell'host, su un disco diverso da quello dei dati:
 * pg_dump -Fc del database e archivio di config/ con .env; conservazione 7 giornalieri +
 * 4 settimanali (domenica).
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type pg from 'pg';
import { createLogger } from '../logger.js';
import { localDateString } from '../time.js';
import type { BackupStatus } from '../api/server.js';

const log = createLogger('backup');

export interface BackupOptions {
  dir: string;
  configDir: string;
  /** File .env da includere nell'archivio della configurazione. */
  envFile: string;
  keepDaily: number;
  keepWeekly: number;
  tz: string;
}

const DB_RE = /^kilowatto-(\d{4}-\d{2}-\d{2})\.dump$/;
const CFG_RE = /^kilowatto-config-(\d{4}-\d{2}-\d{2})\.tar\.gz$/;

/**
 * Sceglie i file da cancellare. Si tengono:
 * - i backup degli ultimi `keepDaily` giorni (oggi compreso);
 * - i backup della domenica delle ultime `keepWeekly` settimane.
 */
export function selectToDelete(names: string[], today: string, keepDaily: number, keepWeekly: number, re: RegExp): string[] {
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const day = 86_400_000;
  return names.filter((name) => {
    const m = re.exec(name);
    if (!m) return false; // file estranei: non si toccano
    const dMs = Date.parse(`${m[1]}T00:00:00Z`);
    const ageDays = Math.round((todayMs - dMs) / day);
    if (ageDays < 0) return false;
    if (ageDays < keepDaily) return false;
    const isSunday = new Date(dMs).getUTCDay() === 0;
    if (isSunday && ageDays < keepWeekly * 7) return false;
    return true;
  });
}

interface ProcResult {
  code: number | null;
  stderr: string;
}

function waitProc(p: ReturnType<typeof spawn>): Promise<ProcResult> {
  return new Promise((resolve) => {
    let stderr = '';
    p.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    p.on('error', (err) => resolve({ code: -1, stderr: err.message }));
    p.on('close', (code) => resolve({ code, stderr }));
  });
}

/**
 * Salva l'output di un comando in `dest` e restituisce i byte scritti. Si scrive in un file
 * `.part`, rinominato solo alla fine: un backup interrotto non sembra mai completo e non
 * sostituisce quello buono. Leggibile solo dal proprietario (contiene i segreti di .env).
 * Esportato per i test.
 */
export async function commandToFile(cmd: string, args: string[], dest: string): Promise<number> {
  await mkdir(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const written = pipeline(proc.stdout!, createWriteStream(part, { mode: 0o600, flush: true })).then(
      () => null,
      (err: Error) => {
        proc.kill();
        return err;
      },
    );
    const [writeError, res] = await Promise.all([written, waitProc(proc)]);
    if (res.code === -1) throw new Error(`${cmd} non avviato: ${res.stderr}`);
    if (writeError) throw writeError;
    if (res.code !== 0) throw new Error(`${cmd} terminato con codice ${res.code}: ${res.stderr.trim()}`);
    const { size } = await stat(part);
    if (size === 0) throw new Error(`${cmd} non ha prodotto dati`);
    await rename(part, dest);
    return size;
  } catch (err) {
    await rm(part, { force: true }).catch(() => undefined);
    throw err;
  }
}

export class BackupService {
  private status: BackupStatus | null = null;
  private running = false;

  constructor(
    private readonly pool: pg.Pool,
    private readonly opts: BackupOptions,
    private readonly onResult: (ok: boolean, message: string | null) => void = () => undefined,
  ) {}

  lastStatus(): BackupStatus | null {
    return this.status;
  }

  async loadLastStatus(): Promise<void> {
    try {
      const res = await this.pool.query<{ time: Date; ok: boolean; message: string | null; bytes: string | null }>(
        'SELECT time, ok, message, bytes FROM backup_log ORDER BY time DESC LIMIT 1',
      );
      const r = res.rows[0];
      if (r) this.status = { time: r.time.getTime(), ok: r.ok, message: r.message, bytes: r.bytes === null ? null : Number(r.bytes) };
    } catch (err) {
      log.warn('lettura dello storico dei backup fallita', err);
    }
  }

  async run(): Promise<BackupStatus> {
    if (this.running) throw new Error('backup già in corso');
    this.running = true;
    const date = localDateString(Date.now(), this.opts.tz);
    const { dir, configDir, envFile } = this.opts;
    let status: BackupStatus;
    try {
      const bytes = await commandToFile('pg_dump', ['-Fc', '--no-owner'], join(dir, 'db', `kilowatto-${date}.dump`));
      // Percorsi come nella cartella del progetto (config/ e .env): si estrae direttamente lì.
      const paths = [configDir, envFile].flatMap((p) => ['-C', dirname(p), basename(p)]);
      await commandToFile('tar', ['-czf', '-', ...paths], join(dir, 'config', `kilowatto-config-${date}.tar.gz`));
      const deleted = [
        ...(await this.prune(join(dir, 'db'), date, DB_RE)),
        ...(await this.prune(join(dir, 'config'), date, CFG_RE)),
      ];
      status = { time: Date.now(), ok: true, bytes, message: deleted.length ? `eliminati ${deleted.length} backup vecchi` : null };
      log.info(`backup completato: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
    } catch (err) {
      status = { time: Date.now(), ok: false, bytes: null, message: (err as Error).message };
      log.error('backup fallito', err);
    } finally {
      this.running = false;
    }
    this.status = status;
    this.onResult(status.ok, status.message);
    await this.pool
      .query('INSERT INTO backup_log (time, ok, bytes, message) VALUES ($1, $2, $3, $4)', [
        new Date(status.time),
        status.ok,
        status.bytes,
        status.message,
      ])
      .catch((err) => log.warn('scrittura di backup_log fallita', err));
    return status;
  }

  private async prune(dir: string, today: string, re: RegExp): Promise<string[]> {
    const del = selectToDelete(await readdir(dir), today, this.opts.keepDaily, this.opts.keepWeekly, re);
    for (const name of del) await rm(join(dir, name));
    return del;
  }
}

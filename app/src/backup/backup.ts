/**
 * Backup giornaliero (spec §7): pg_dump -Fc | rclone rcat su Google Drive, senza file temporanei
 * sulla SD; archivio di config/ (senza .env); conservazione 7 giornalieri + 4 settimanali (domenica).
 */
import { spawn } from 'node:child_process';
import type pg from 'pg';
import { createLogger } from '../logger.js';
import { localDateString } from '../time.js';
import type { BackupStatus } from '../api/server.js';

const log = createLogger('backup');

export interface BackupOptions {
  remote: string; // es. gdrive:kilowatto
  configDir: string;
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

/** Esegue `producer | rclone rcat <dest>` e restituisce i byte trasferiti. */
async function pipeToRemote(cmd: string, args: string[], dest: string): Promise<number> {
  const producer = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const rclone = spawn('rclone', ['rcat', dest], { stdio: ['pipe', 'ignore', 'pipe'] });
  let bytes = 0;
  producer.stdout!.on('data', (d: Buffer) => {
    bytes += d.length;
  });
  producer.stdout!.pipe(rclone.stdin!);
  const [p, r] = await Promise.all([waitProc(producer), waitProc(rclone)]);
  if (p.code !== 0) throw new Error(`${cmd} terminato con codice ${p.code}: ${p.stderr.trim()}`);
  if (r.code !== 0) throw new Error(`rclone rcat terminato con codice ${r.code}: ${r.stderr.trim()}`);
  if (bytes === 0) throw new Error(`${cmd} non ha prodotto dati`);
  return bytes;
}

async function rclone(args: string[]): Promise<string> {
  const p = spawn('rclone', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout!.on('data', (d: Buffer) => {
    out += d.toString();
  });
  const r = await waitProc(p);
  if (r.code !== 0) throw new Error(`rclone ${args[0]} terminato con codice ${r.code}: ${r.stderr.trim()}`);
  return out;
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
    const remote = this.opts.remote.replace(/\/+$/, '');
    let status: BackupStatus;
    try {
      const bytes = await pipeToRemote('pg_dump', ['-Fc', '--no-owner'], `${remote}/db/kilowatto-${date}.dump`);
      await pipeToRemote('tar', ['-czf', '-', '-C', this.opts.configDir, '.'], `${remote}/config/kilowatto-config-${date}.tar.gz`);
      const deleted = [
        ...(await this.prune(`${remote}/db`, date, DB_RE)),
        ...(await this.prune(`${remote}/config`, date, CFG_RE)),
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
    const names = (await rclone(['lsf', '--files-only', dir])).split('\n').map((s) => s.trim()).filter(Boolean);
    const del = selectToDelete(names, today, this.opts.keepDaily, this.opts.keepWeekly, re);
    for (const name of del) await rclone(['deletefile', `${dir}/${name}`]);
    return del;
  }
}

/**
 * Notifica Telegram all'avvio: dice se il riavvio segue un arresto ordinato o improvviso
 * (blackout, crash) e per quanto tempo kilowatto è rimasto fermo.
 *
 * L'orologio del Pi non è affidabile subito dopo un blackout (niente RTC), quindi l'ora di
 * avvio si ricava dall'ora dei server di Telegram meno il tempo trascorso dall'avvio del
 * processo (orologio monotono). Dopo un blackout anche il router riparte: l'invio si ripete
 * finché Telegram non è raggiungibile.
 */
import type pg from 'pg';
import { createLogger } from '../logger.js';
import { localDateString } from '../time.js';

const log = createLogger('startup');

/** Dalla terza ripartenza in un'ora si manda un solo avviso e poi si tace (crash a ripetizione). */
export const RESTART_LOOP_COUNT = 3;
/** Oltre questo ritardo il messaggio riporta l'ora di avvio: la rete è tornata dopo. */
const LATE_MS = 2 * 60_000;
const RETRY_BASE_MS = 10_000;
const RETRY_MAX_MS = 5 * 60_000;
const GIVE_UP_MS = 24 * 3600_000;

export interface StartupInfo {
  /** Esecuzione precedente; null al primo avvio. stoppedAt è null se non è finita con un arresto ordinato. */
  previous: { startedAt: number; stoppedAt: number | null } | null;
  /** Istante dell'ultimo dato salvato nel DB. */
  lastDataAt: number | null;
  /** Avvii nell'ultima ora, compreso questo. */
  startsLastHour: number;
  /** Intervallo di scrittura sul DB: in un arresto improvviso si perdono al massimo questi dati. */
  flushIntervalSec: number;
}

/** Registra l'avvio e raccoglie i dati per il messaggio. Restituisce anche l'id dell'esecuzione. */
export async function recordStart(pool: pg.Pool, flushIntervalSec: number): Promise<{ runId: number; info: StartupInfo }> {
  const runId = (await pool.query<{ id: number }>('INSERT INTO app_run DEFAULT VALUES RETURNING id')).rows[0]!.id;
  const prev = await pool.query<{ started_at: Date; stopped_at: Date | null }>(
    'SELECT started_at, stopped_at FROM app_run WHERE id < $1 ORDER BY id DESC LIMIT 1',
    [runId],
  );
  const count = await pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app_run WHERE started_at > now() - INTERVAL '1 hour'",
  );
  const last = await pool.query<{ t: Date | null }>(
    "SELECT max(time) AS t FROM measurement WHERE time > now() - INTERVAL '30 days'",
  );
  const p = prev.rows[0];
  return {
    runId,
    info: {
      previous: p ? { startedAt: p.started_at.getTime(), stoppedAt: p.stopped_at?.getTime() ?? null } : null,
      lastDataAt: last.rows[0]?.t?.getTime() ?? null,
      startsLastHour: count.rows[0]?.n ?? 1,
      flushIntervalSec,
    },
  };
}

/** Segna l'arresto ordinato (da chiamare nello shutdown, prima di chiudere il pool). */
export async function recordStop(pool: pg.Pool, runId: number): Promise<void> {
  await pool.query('UPDATE app_run SET stopped_at = now() WHERE id = $1', [runId]);
}

export function formatDuration(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'meno di un minuto';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} giorni e ${h % 24} h` : `${d} giorni`;
}

/** "alle 14:32" se è lo stesso giorno di `ref`, altrimenti "il 20/12 alle 14:32". */
function formatWhen(t: number, ref: number, tz: string): string {
  const time = new Date(t).toLocaleTimeString('it-IT', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  if (localDateString(t, tz) === localDateString(ref, tz)) return `alle ${time}`;
  const day = new Date(t).toLocaleDateString('it-IT', { timeZone: tz, day: '2-digit', month: '2-digit' });
  return `il ${day} alle ${time}`;
}

/**
 * Testo del messaggio. `startedAt` è l'ora (vera) di avvio, `sentAt` quella dell'invio.
 * null = nessun messaggio (riavvii a ripetizione, già segnalati).
 */
export function startupMessage(info: StartupInfo, startedAt: number, sentAt: number, tz: string): string | null {
  if (info.startsLastHour > RESTART_LOOP_COUNT) return null;
  const lines: string[] = [];
  const prev = info.previous;
  if (info.startsLastHour === RESTART_LOOP_COUNT) {
    lines.push(
      `⚠️ kilowatto si è avviato ${RESTART_LOOP_COUNT} volte nell'ultima ora: controlla i log (docker compose logs app). Fino a quando non si stabilizza, gli altri avvii non vengono notificati.`,
    );
  } else if (!prev) {
    lines.push('🔌 kilowatto avviato per la prima volta.');
  } else if (prev.stoppedAt !== null) {
    const down = startedAt - prev.stoppedAt;
    lines.push(
      `🔄 kilowatto riavviato. Arresto ordinato ${formatWhen(prev.stoppedAt, startedAt, tz)}` +
        (down >= 0 ? `, fermo per ${formatDuration(down)}.` : '.'),
    );
  } else {
    lines.push('⚡ kilowatto riavviato dopo un arresto improvviso (blackout, crash o spegnimento forzato).');
    if (info.lastDataAt !== null) {
      const down = startedAt - info.lastDataAt;
      lines.push(
        `Ultimo dato salvato ${formatWhen(info.lastDataAt, startedAt, tz)}: lo spegnimento è avvenuto entro i ${formatDuration(info.flushIntervalSec * 1000)} successivi` +
          (down >= 0 ? `. Fermo per circa ${formatDuration(down)}.` : '.'),
      );
    }
  }
  if (sentAt - startedAt > LATE_MS) {
    lines.push(
      `Avviato ${formatWhen(startedAt, sentAt, tz)}: il messaggio parte solo ora perché fino a ora Telegram non era raggiungibile (rete o internet assenti).`,
    );
  }
  return lines.join('\n');
}

export interface StartupNotifier {
  readonly configured: boolean;
  serverTime(): Promise<number>;
  sendOnce(text: string): Promise<void>;
}

export interface SendStartupOptions {
  tz: string;
  /** Millisecondi dall'avvio del processo (orologio monotono). Default: performance.now(). */
  uptimeMs?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** Un errore 4xx (tranne 429) non si risolve ripetendo: token o chat id sbagliati. */
function isPermanent(err: Error): boolean {
  const m = /^HTTP (\d{3})/.exec(err.message);
  return m !== null && m[1]!.startsWith('4') && m[1] !== '429';
}

/**
 * Invia la notifica di avvio, ripetendo con attese crescenti (10 s … 5 min) finché Telegram
 * non risponde, per al massimo 24 ore. Restituisce true se il messaggio è partito.
 */
export async function sendStartupNotice(notifier: StartupNotifier, info: StartupInfo, opts: SendStartupOptions): Promise<boolean> {
  const uptime = opts.uptimeMs ?? (() => performance.now());
  const sleep = opts.sleep ?? abortableSleep;
  if (!notifier.configured) {
    log.info('Telegram non configurato: nessuna notifica di avvio');
    return false;
  }
  for (let attempt = 0; !opts.signal?.aborted; attempt++) {
    try {
      const now = await notifier.serverTime();
      const text = startupMessage(info, now - uptime(), now, opts.tz);
      if (text === null) {
        log.warn('avvii ripetuti: notifica di avvio non inviata');
        return false;
      }
      await notifier.sendOnce(text);
      log.info('notifica di avvio inviata');
      return true;
    } catch (err) {
      const e = err as Error;
      if (isPermanent(e)) {
        log.warn(`notifica di avvio non inviata: ${e.message}`);
        return false;
      }
      if (uptime() > GIVE_UP_MS) {
        log.warn(`notifica di avvio abbandonata dopo 24 h: ${e.message}`);
        return false;
      }
      const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
      log.warnThrottled('startup', `Telegram non raggiungibile, la notifica di avvio verrà ripetuta: ${e.message}`);
      await sleep(delay, opts.signal);
    }
  }
  return false;
}

/**
 * Logger minimale: una riga per messaggio su stdout/stderr, livello configurabile,
 * e limitazione della frequenza per i messaggi ripetuti (spec §6).
 */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

const ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

let current: LogLevel = parseLevel(process.env.LOG_LEVEL);
const lastEmitted = new Map<string, number>();

function parseLevel(v: string | undefined): LogLevel {
  return v && v in ORDER ? (v as LogLevel) : 'warn';
}

export function setLogLevel(level: LogLevel): void {
  current = level;
}

function emit(level: LogLevel, component: string, msg: string, extra?: unknown): void {
  if (ORDER[level] > ORDER[current]) return;
  let line = `${new Date().toISOString()} ${level.toUpperCase()} [${component}] ${msg}`;
  if (extra !== undefined) {
    line += ' ' + (extra instanceof Error ? extra.message : safeJson(extra));
  }
  if (level === 'error' || level === 'warn') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export interface Logger {
  error(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  info(msg: string, extra?: unknown): void;
  debug(msg: string, extra?: unknown): void;
  /**
   * Come warn, ma emette al massimo un messaggio ogni `intervalMs` per la stessa chiave.
   * Usato per errori ripetuti (dispositivo offline, valori scartati).
   */
  warnThrottled(key: string, msg: string, extra?: unknown, intervalMs?: number): void;
}

export function createLogger(component: string): Logger {
  return {
    error: (m, e) => emit('error', component, m, e),
    warn: (m, e) => emit('warn', component, m, e),
    info: (m, e) => emit('info', component, m, e),
    debug: (m, e) => emit('debug', component, m, e),
    warnThrottled(key, m, e, intervalMs = 10 * 60_000) {
      const k = `${component}:${key}`;
      const now = Date.now();
      const last = lastEmitted.get(k) ?? 0;
      if (now - last < intervalMs) return;
      lastEmitted.set(k, now);
      emit('warn', component, m, e);
    },
  };
}

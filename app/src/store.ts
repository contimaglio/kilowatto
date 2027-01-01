/**
 * Punto unico di ingresso dei dati (spec §3.5, §5.2):
 * - valida i valori;
 * - aggiorna lo stato in memoria (tempo reale);
 * - accoda le righe nel buffer, scritto sul DB a blocchi (flush periodico e su SIGTERM);
 * - salva gli stati (kind = state) solo quando cambiano.
 */
import { EventEmitter } from 'node:events';
import type pg from 'pg';
import { createLogger } from './logger.js';
import { validateValue } from './metrics.js';
import type { Registry } from './db/registry.js';
import { clockLooksValid } from './time.js';

const log = createLogger('store');

export interface LiveValue {
  t: number;
  v: number;
  label?: string;
}

interface Row {
  t: number;
  metricId: number;
  v: number;
}

export interface EventRow extends Row {
  label: string | null;
}

export interface Point {
  t: number;
  v: number;
}

export interface StoreOptions {
  /** Oltre questa età (ms) le righe non scritte vengono scartate se il DB resta irraggiungibile. */
  maxBufferAgeMs: number;
  clockCheck?: () => boolean;
}

export interface SampleEvent {
  key: string;
  t: number;
  v: number;
  label?: string;
}

export class Store extends EventEmitter<{ sample: [SampleEvent] }> {
  private live = new Map<string, LiveValue>();
  private info = new Map<string, unknown>();
  private rows: Row[] = [];
  private upserts: Row[] = [];
  private events: EventRow[] = [];
  private inflight: Row[] = [];
  private inflightEvents: EventRow[] = [];
  private flushing = false;
  private clockWarned = false;
  lastFlushAt: number | null = null;
  lastFlushError: string | null = null;

  constructor(
    private readonly registry: Registry,
    private readonly opts: StoreOptions,
  ) {
    super();
  }

  /**
   * Registra un campione. `upsert` = true per sorgenti che possono ripetere lo stesso timestamp
   * con valori aggiornati (Regione Toscana). Restituisce false se il valore è stato scartato.
   */
  record(key: string, t: number, v: number, options: { upsert?: boolean; label?: string } = {}): boolean {
    const clockOk = (this.opts.clockCheck ?? clockLooksValid)();
    if (!clockOk) {
      if (!this.clockWarned) log.warn('orologio di sistema non ancora sincronizzato: dati scartati');
      this.clockWarned = true;
      return false;
    }
    this.clockWarned = false;
    const m = this.registry.get(key);
    if (!m) {
      log.warnThrottled(`unknown:${key}`, `metrica sconosciuta ${key}`);
      return false;
    }
    const prev = this.live.get(key);
    const check = validateValue(m.def, v, prev, t);
    if (!check.ok) {
      log.warnThrottled(`invalid:${key}`, `${key}: valore scartato, ${check.reason}`);
      return false;
    }
    if (m.def.kind === 'state') {
      if (prev && prev.v === v) {
        this.live.set(key, { t, v, label: options.label ?? prev.label });
        return true;
      }
      this.events.push({ t, metricId: m.id, v, label: options.label ?? null });
    } else if (options.upsert) {
      this.upserts.push({ t, metricId: m.id, v });
    } else {
      this.rows.push({ t, metricId: m.id, v });
    }
    // Per l'upsert di un dato più vecchio dell'ultimo noto, lo stato live non torna indietro.
    if (!prev || t >= prev.t) this.live.set(key, { t, v, ...(options.label ? { label: options.label } : {}) });
    this.emit('sample', { key, t, v, ...(options.label ? { label: options.label } : {}) });
    return true;
  }

  /**
   * All'avvio ricarica dal DB l'ultimo valore di stati e contatori, così:
   * - uno stato invariato dopo un riavvio non genera un nuovo evento;
   * - la validazione dei contatori (monotonia) funziona anche sulla prima lettura.
   */
  async seedFromDb(pool: pg.Pool): Promise<void> {
    const all = this.registry.all();
    const stateIds = all.filter((m) => m.def.kind === 'state').map((m) => m.id);
    const counterIds = all.filter((m) => m.def.kind === 'counter').map((m) => m.id);
    if (stateIds.length) {
      const res = await pool.query<{ metric_id: number; time: Date; value: number; label: string | null }>(
        `SELECT DISTINCT ON (metric_id) metric_id, time, value, label FROM event
         WHERE metric_id = ANY($1::smallint[]) ORDER BY metric_id, time DESC`,
        [stateIds],
      );
      for (const r of res.rows) this.seed(r.metric_id, r.time.getTime(), r.value, r.label ?? undefined);
    }
    if (counterIds.length) {
      const res = await pool.query<{ metric_id: number; time: Date; value: number }>(
        `SELECT DISTINCT ON (metric_id) metric_id, time, value FROM measurement
         WHERE metric_id = ANY($1::smallint[]) AND time > now() - INTERVAL '2 days'
         ORDER BY metric_id, time DESC`,
        [counterIds],
      );
      for (const r of res.rows) this.seed(r.metric_id, r.time.getTime(), r.value);
    }
  }

  private seed(metricId: number, t: number, v: number, label?: string): void {
    const m = this.registry.byMetricId(metricId);
    if (m && !this.live.has(m.key)) this.live.set(m.key, { t, v, ...(label ? { label } : {}) });
  }

  /** Imposta un valore live senza salvarlo (metriche calcolate al volo). */
  setLive(key: string, t: number, v: number): void {
    this.live.set(key, { t, v });
  }

  getLive(key: string): LiveValue | undefined {
    return this.live.get(key);
  }

  liveSnapshot(): Record<string, LiveValue> {
    return Object.fromEntries(this.live);
  }

  /** Informazioni statiche (es. impostazioni della batteria lette all'avvio). */
  setInfo(key: string, value: unknown): void {
    this.info.set(key, value);
  }

  infoSnapshot(): Record<string, unknown> {
    return Object.fromEntries(this.info);
  }

  /** Punti non ancora scritti sul DB (buffer + flush in corso), per unire i grafici recenti. */
  pending(metricId: number, from: number, to: number): Point[] {
    const out: Point[] = [];
    for (const list of [this.inflight, this.rows, this.upserts]) {
      for (const r of list) if (r.metricId === metricId && r.t >= from && r.t <= to) out.push({ t: r.t, v: r.v });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /** Eventi non ancora scritti sul DB; senza `metricId`, di tutte le metriche. */
  pendingEvents(metricId: number | null, from: number, to: number): EventRow[] {
    return [...this.inflightEvents, ...this.events].filter((e) => (metricId === null || e.metricId === metricId) && e.t >= from && e.t <= to);
  }

  pendingCount(): number {
    return this.rows.length + this.upserts.length + this.events.length;
  }

  /** Scrive il buffer sul DB. In caso di errore le righe restano in coda (entro maxBufferAgeMs). */
  async flush(pool: pg.Pool): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    const rows = this.rows;
    const upserts = this.upserts;
    const events = this.events;
    this.rows = [];
    this.upserts = [];
    this.events = [];
    this.inflight = [...rows, ...upserts];
    this.inflightEvents = events;
    try {
      if (rows.length) await insertRows(pool, rows, false);
      if (upserts.length) await insertRows(pool, upserts, true);
      if (events.length) await insertEvents(pool, events);
      this.lastFlushAt = Date.now();
      this.lastFlushError = null;
      log.debug(`flush: ${rows.length} righe, ${upserts.length} upsert, ${events.length} eventi`);
    } catch (err) {
      this.lastFlushError = (err as Error).message;
      log.warnThrottled('flush', 'scrittura sul DB fallita, dati mantenuti nel buffer', err);
      const cutoff = Date.now() - this.opts.maxBufferAgeMs;
      const keep = <T extends Row>(list: T[]) => list.filter((r) => r.t >= cutoff);
      const dropped = rows.length + upserts.length - keep(rows).length - keep(upserts).length;
      if (dropped > 0) log.warn(`buffer: scartate ${dropped} righe più vecchie di ${this.opts.maxBufferAgeMs / 60000} min`);
      this.rows = [...keep(rows), ...this.rows];
      this.upserts = [...keep(upserts), ...this.upserts];
      this.events = [...events, ...this.events];
    } finally {
      this.inflight = [];
      this.inflightEvents = [];
      this.flushing = false;
    }
  }
}

async function insertRows(pool: pg.Pool, rows: Row[], upsert: boolean): Promise<void> {
  // Deduplica (metric_id, time) dentro lo stesso blocco: ON CONFLICT non accetta doppioni nello stesso comando.
  const map = new Map<string, Row>();
  for (const r of rows) map.set(`${r.metricId}:${r.t}`, r);
  const list = [...map.values()];
  const conflict = upsert ? 'DO UPDATE SET value = EXCLUDED.value' : 'DO NOTHING';
  await pool.query(
    `INSERT INTO measurement (time, metric_id, value)
     SELECT * FROM unnest($1::timestamptz[], $2::smallint[], $3::float8[])
     ON CONFLICT (metric_id, time) ${conflict}`,
    [list.map((r) => new Date(r.t)), list.map((r) => r.metricId), list.map((r) => r.v)],
  );
}

async function insertEvents(pool: pg.Pool, rows: EventRow[]): Promise<void> {
  await pool.query(
    `INSERT INTO event (time, metric_id, value, label)
     SELECT * FROM unnest($1::timestamptz[], $2::smallint[], $3::int[], $4::text[])
     ON CONFLICT (metric_id, time) DO NOTHING`,
    [rows.map((r) => new Date(r.t)), rows.map((r) => r.metricId), rows.map((r) => Math.trunc(r.v)), rows.map((r) => r.label)],
  );
}

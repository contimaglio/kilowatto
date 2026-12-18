/**
 * Stazione meteo della Regione Toscana (spec §3.4).
 * L'endpoint restituisce JSON con solo l'ultima lettura di ogni sensore, ciascuno con il proprio
 * timestamp in ora locale ("dd/MM/yyyy HH:mm:ss"). Si interroga ai minuti 10/25/40/55; se un
 * sensore non è ancora aggiornato si riprova dopo 2 minuti (max 2 volte). Salvataggio in upsert
 * sul timestamp dell'osservazione.
 */
import { Cron } from 'croner';
import type { AlertsConfig, ToscanaDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey, type MetricDef } from '../../metrics.js';
import type { Store } from '../../store.js';
import { parseItalianDateTime } from '../../time.js';
import type { Driver, DriverStatus } from '../types.js';
import { defaultFetcher, type Fetcher } from '../shelly/em.js';

interface SensorSpec {
  block: string;
  field: string;
  metric: MetricDef;
}

export const TOSCANA_SENSORS: SensorSpec[] = [
  { block: 'termo', field: 'value', metric: { code: 'outdoor_temp', name: 'Temperatura esterna', unit: '°C', kind: 'gauge', agg: 'avg', min: -30, max: 50 } },
  { block: 'igro', field: 'value', metric: { code: 'outdoor_humidity', name: 'Umidità esterna', unit: '%', kind: 'gauge', agg: 'avg', min: 0, max: 100 } },
  { block: 'radio', field: 'value', metric: { code: 'solar_radiation', name: 'Radiazione solare', unit: 'W/m²', kind: 'gauge', agg: 'avg', min: 0, max: 1500 } },
  { block: 'anemo', field: 'speed', metric: { code: 'wind_speed', name: 'Velocità del vento', unit: 'm/s', kind: 'gauge', agg: 'avg', min: 0, max: 80 } },
  { block: 'anemo', field: 'dir', metric: { code: 'wind_dir', name: 'Direzione del vento', unit: '°', kind: 'gauge', agg: 'circular', min: 0, max: 360 } },
  // TODO spec §3.4: CUM00 interpretato come pioggia dell'intervallo di 15 min che termina al timestamp.
  { block: 'pluvio', field: 'CUM00', metric: { code: 'rain', name: 'Pioggia (15 min)', unit: 'mm', kind: 'gauge', agg: 'sum', min: 0, max: 200 } },
];

type Block = Record<string, string | undefined>;
export type ToscanaPayload = Record<string, Block | undefined>;

export interface ParsedReading {
  key: string; // block.field
  metricCode: string;
  t: number;
  value: number;
  ambiguous: boolean;
}

/** Estrae le letture valide dal JSON. Lancia un errore se il formato non è quello atteso. */
export function parseToscana(payload: unknown, tz = 'Europe/Rome'): { readings: ParsedReading[]; cum01?: { t: number; value: number } } {
  if (!payload || typeof payload !== 'object') throw new Error('risposta non JSON');
  const p = payload as ToscanaPayload;
  const known = ['termo', 'igro', 'radio', 'anemo', 'pluvio'].filter((b) => p[b] && typeof p[b] === 'object');
  if (known.length === 0) throw new Error('formato inatteso: nessun blocco sensore riconosciuto');
  const readings: ParsedReading[] = [];
  for (const s of TOSCANA_SENSORS) {
    const block = p[s.block];
    if (!block) continue;
    const raw = block[s.field];
    const date = block.date;
    if (raw === undefined || raw === '-' || raw === '' || !date) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    const parsed = parseItalianDateTime(date, tz);
    if (!parsed) throw new Error(`formato data inatteso nel blocco ${s.block}: "${date}"`);
    readings.push({ key: `${s.block}.${s.field}`, metricCode: s.metric.code, t: parsed.date.getTime(), value, ambiguous: parsed.ambiguous });
  }
  let cum01: { t: number; value: number } | undefined;
  const pl = p.pluvio;
  if (pl?.CUM01 && pl.CUM01 !== '-' && pl.date) {
    const d = parseItalianDateTime(pl.date, tz);
    const v = Number(pl.CUM01);
    if (d && Number.isFinite(v)) cum01 = { t: d.date.getTime(), value: v };
  }
  return { readings, ...(cum01 ? { cum01 } : {}) };
}

export class ToscanaDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private cron: Cron | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private lastSeen = new Map<string, number>();
  private rainHistory: Array<{ t: number; v: number }> = [];
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: ToscanaDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
    private readonly tz: string,
    private readonly fetcher: Fetcher = defaultFetcher,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`toscana:${cfg.code}`);
  }

  registration(): DeviceRegistration {
    return { code: this.code, driver: 'toscana-cfr', name: this.name, metrics: TOSCANA_SENSORS.map((s) => s.metric) };
  }

  status(): DriverStatus {
    return {
      lastSuccess: this.lastSuccess,
      lastError: this.lastError,
      offlineAfterMs: this.alerts.offline.toscana_cycles * 15 * 60_000 + 5 * 60_000,
    };
  }

  start(): void {
    this.cron = new Cron(this.cfg.schedule, { timezone: this.tz, protect: true }, () => this.cycle(0));
    // Prima lettura subito all'avvio (upsert idempotente).
    void this.cycle(this.cfg.max_retries);
  }

  async stop(): Promise<void> {
    this.cron?.stop();
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  /** Un ciclo di lettura; `attempt` conta i tentativi già fatti. Esportato per i test. */
  async cycle(attempt: number): Promise<void> {
    if (attempt === 0 && this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    let stale = 0;
    try {
      const url = this.cfg.url.replace('{station}', encodeURIComponent(this.cfg.station_id));
      const payload = await this.fetcher(url, this.cfg.timeout_ms);
      const { readings, cum01 } = parseToscana(payload, this.tz);
      let fresh = 0;
      for (const r of readings) {
        if (this.lastSeen.get(r.key) === r.t) {
          stale++;
          continue;
        }
        if (r.ambiguous) this.log.warn(`${r.key}: ora ambigua (cambio d'ora), presa la prima occorrenza`);
        if (this.store.record(metricKey(this.code, r.metricCode), r.t, r.value, { upsert: true })) {
          this.lastSeen.set(r.key, r.t);
          fresh++;
          if (r.metricCode === 'rain') this.trackRain(r.t, r.value, cum01);
        }
      }
      if (fresh > 0) {
        this.lastSuccess = Date.now();
        this.lastError = null;
      }
    } catch (err) {
      this.lastError = (err as Error).message;
      this.log.warnThrottled('fetch', 'lettura della stazione fallita', err);
      stale = 1;
    }
    if (stale > 0 && attempt < this.cfg.max_retries) {
      this.retryTimer = setTimeout(() => void this.cycle(attempt + 1), this.cfg.retry_delay_sec * 1000);
    }
  }

  /** Controllo di coerenza (TODO CUM00): la somma degli ultimi 4 CUM00 dovrebbe valere CUM01. */
  private trackRain(t: number, v: number, cum01?: { t: number; value: number }): void {
    this.rainHistory = [...this.rainHistory.filter((r) => r.t > t - 3600_000 && r.t !== t), { t, v }].sort((a, b) => a.t - b.t);
    if (!cum01 || cum01.t !== t || this.rainHistory.length < 4) return;
    const sum = this.rainHistory.reduce((s, r) => s + r.v, 0);
    if (Math.abs(sum - cum01.value) > 0.25) {
      this.log.warnThrottled(
        'rain-check',
        `pioggia: somma ultimi 4 CUM00 = ${sum.toFixed(1)} mm, CUM01 = ${cum01.value} mm. Verificare il significato di CUM00 (TODO spec §3.4)`,
        undefined,
        24 * 3600_000,
      );
    }
  }
}

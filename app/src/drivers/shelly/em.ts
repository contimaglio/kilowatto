/**
 * Shelly EM Gen1 (spec §3.2): polling di GET /status ogni `interval_sec` (default 60 s).
 * Per ogni canale configurato: potenza (W), contatore di energia (kWh, da `total` in Wh),
 * tensione (solo se richiesta). Letture con is_valid = false vengono scartate.
 */
import type { AlertsConfig, ShellyEmDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey, type MetricDef } from '../../metrics.js';
import type { Store } from '../../store.js';
import { clampLoadNoise, type Driver, type DriverStatus } from '../types.js';

interface EmeterStatus {
  power?: number;
  voltage?: number;
  total?: number;
  is_valid?: boolean;
}

export interface ShellyEmStatus {
  emeters?: EmeterStatus[];
}

export type Fetcher = (url: string, timeoutMs: number) => Promise<unknown>;

export const defaultFetcher: Fetcher = async (url, timeoutMs) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export class ShellyEmDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: ShellyEmDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
    private readonly fetcher: Fetcher = defaultFetcher,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`shelly-em:${cfg.code}`);
  }

  /** Codici delle metriche di potenza dei canali (usati per il calcolo di "altro consumo"). */
  powerMetricKeys(): string[] {
    return this.cfg.channels.map((c) => metricKey(this.code, `${c.code}_power`));
  }

  registration(): DeviceRegistration {
    const metrics: MetricDef[] = [];
    for (const ch of this.cfg.channels) {
      metrics.push({ code: `${ch.code}_power`, name: `Potenza ${ch.name}`, unit: 'W', kind: 'gauge', agg: 'avg', min: -1000, max: 15000 });
      metrics.push({
        code: `${ch.code}_energy`,
        name: `Energia ${ch.name}`,
        unit: 'kWh',
        kind: 'counter',
        agg: 'delta',
        min: 0,
        maxRatePerHour: 12,
      });
      if (ch.voltage) {
        metrics.push({ code: 'voltage', name: 'Tensione di rete (Shelly EM)', unit: 'V', kind: 'gauge', agg: 'avg', min: 100, max: 300 });
      }
    }
    return { code: this.code, driver: 'shelly-gen1-em', name: this.name, metrics };
  }

  status(): DriverStatus {
    return {
      lastSuccess: this.lastSuccess,
      lastError: this.lastError,
      offlineAfterMs: this.alerts.offline.polling_min * 60_000,
    };
  }

  start(): void {
    this.running = true;
    this.schedule();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(): void {
    if (!this.running) return;
    const period = this.cfg.interval_sec * 1000;
    const delay = period - (Date.now() % period);
    this.timer = setTimeout(async () => {
      await this.poll(Math.round(Date.now() / 1000) * 1000);
      this.schedule();
    }, delay);
  }

  /** Esegue una lettura. Esportato per i test. */
  async poll(t: number): Promise<void> {
    try {
      const status = (await this.fetcher(`http://${this.cfg.host}/status`, this.cfg.timeout_ms)) as ShellyEmStatus;
      this.ingest(status, t);
      this.lastSuccess = Date.now();
      this.lastError = null;
    } catch (err) {
      this.lastError = (err as Error).message;
      this.log.warnThrottled('poll', `lettura di ${this.cfg.host} fallita`, err);
    }
  }

  ingest(status: ShellyEmStatus, t: number): void {
    const emeters = status.emeters;
    if (!Array.isArray(emeters)) throw new Error('risposta senza "emeters"');
    for (const ch of this.cfg.channels) {
      const em = emeters[ch.index];
      if (!em) throw new Error(`canale ${ch.index} assente nella risposta`);
      if (em.is_valid === false) {
        this.log.warnThrottled(`invalid:${ch.index}`, `canale ${ch.index}: lettura non valida (is_valid=false)`);
        continue;
      }
      if (typeof em.power === 'number') {
        this.store.record(metricKey(this.code, `${ch.code}_power`), t, clampLoadNoise(em.power, this.cfg.noise_floor_w));
      }
      if (typeof em.total === 'number') {
        this.store.record(metricKey(this.code, `${ch.code}_energy`), t, Math.round(em.total) / 1000);
      }
      if (ch.voltage && typeof em.voltage === 'number') this.store.record(metricKey(this.code, 'voltage'), t, em.voltage);
    }
  }
}

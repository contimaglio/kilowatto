/**
 * Refoss EM06P: monitor a 6 canali (A1, B1, C1, A2, B2, C2 = em:1..em:6).
 * Polling di GET /rpc/Refoss.Status.Get ogni `interval_sec` (default 60 s), senza WebSocket.
 *
 * Il firmware 2.1.x non espone un contatore di energia totale, solo contatori giorno,
 * settimana, mese e anno, che si azzerano. Come contatore si usa `year_energy` (kWh):
 * a capodanno riparte da zero, e il reset viene accettato come ripartenza del contatore
 * (vedi validateValue). Si perde al massimo l'energia di un intervallo di lettura.
 *
 * L'autenticazione locale (auth_en) non è gestita: se attiva, la lettura fallisce con 401.
 */
import { REFOSS_CHANNELS, type AlertsConfig, type RefossEm06pDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey, type MetricDef } from '../../metrics.js';
import type { Store } from '../../store.js';
import { defaultFetcher, type Fetcher } from '../shelly/em.js';
import { clampLoadNoise, type Driver, type DriverStatus } from '../types.js';

interface EmChannelStatus {
  power?: number;
  voltage?: number;
  current?: number;
  pf?: number;
  year_energy?: number;
}

export type RefossStatus = Record<string, unknown>;

/** Etichetta fisica (A1…C2) → chiave della risposta RPC (em:1…em:6). */
export const refossKey = (channel: (typeof REFOSS_CHANNELS)[number]): string => `em:${REFOSS_CHANNELS.indexOf(channel) + 1}`;

export class RefossEm06pDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: RefossEm06pDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
    private readonly fetcher: Fetcher = defaultFetcher,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`refoss:${cfg.code}`);
  }

  /** Metriche di potenza dei canali (per "altro consumo" e per l'alert di prelievo). */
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
        maxRatePerHour: 15,
      });
    }
    return { code: this.code, driver: 'refoss-em06p', name: this.name, metrics };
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
      const status = (await this.fetcher(`http://${this.cfg.host}/rpc/Refoss.Status.Get`, this.cfg.timeout_ms)) as RefossStatus;
      this.ingest(status, t);
      this.lastSuccess = Date.now();
      this.lastError = null;
    } catch (err) {
      this.lastError = (err as Error).message;
      this.log.warnThrottled('poll', `lettura di ${this.cfg.host} fallita`, err);
    }
  }

  ingest(status: RefossStatus, t: number): void {
    if (!status || typeof status !== 'object') throw new Error('risposta non valida');
    let found = 0;
    for (const ch of this.cfg.channels) {
      const em = status[refossKey(ch.channel)] as EmChannelStatus | undefined;
      if (!em || typeof em !== 'object') {
        this.log.warnThrottled(`missing:${ch.channel}`, `canale ${ch.channel} assente nella risposta`);
        continue;
      }
      found++;
      if (typeof em.power === 'number') {
        const power = ch.invert ? -em.power : em.power;
        this.store.record(metricKey(this.code, `${ch.code}_power`), t, clampLoadNoise(power, this.cfg.noise_floor_w));
      }
      if (typeof em.year_energy === 'number') {
        this.store.record(metricKey(this.code, `${ch.code}_energy`), t, em.year_energy);
      }
    }
    if (found === 0) throw new Error('nessun canale nella risposta');
  }
}

/**
 * Relè Shelly Gen1 con misura di potenza (Shelly 1PM, spec §3.3b): polling di GET /status e
 * comando con GET /relay/0?turn=on|off. Il programma orario resta sul dispositivo: qui si
 * accende e si spegne soltanto, le regole non vengono toccate.
 * La potenza si chiama `power`, non `*_power`: non è un sottocontatore, perché il circuito
 * delle luci è già misurato dal Refoss e verrebbe contato due volte.
 */
import type { AlertsConfig, ShellyRelayDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey } from '../../metrics.js';
import type { Store } from '../../store.js';
import type { Driver, DriverStatus } from '../types.js';
import { defaultFetcher, type Fetcher } from './em.js';

interface RelayStatus {
  relays?: Array<{ ison?: boolean }>;
  meters?: Array<{ power?: number; is_valid?: boolean }>;
}

export class ShellyRelayDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  /** Cambia a ogni comando: una lettura iniziata prima può riportare lo stato vecchio e si scarta. */
  private commands = 0;
  private readonly log;

  constructor(
    private readonly cfg: ShellyRelayDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
    private readonly fetcher: Fetcher = defaultFetcher,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`shelly-relay:${cfg.code}`);
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'shelly-gen1-relay',
      name: this.name,
      metrics: [
        { code: 'output', name: this.name, kind: 'state', agg: 'none', min: 0, max: 1 },
        { code: 'power', name: `Potenza ${this.name}`, unit: 'W', kind: 'gauge', agg: 'avg', min: 0, max: 4000 },
      ],
    };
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
    const commands = this.commands;
    try {
      const status = (await this.fetcher(`http://${this.cfg.host}/status`, this.cfg.timeout_ms)) as RelayStatus;
      if (commands !== this.commands) return;
      const on = status.relays?.[0]?.ison;
      if (typeof on !== 'boolean') throw new Error('risposta senza lo stato del relè');
      this.recordOutput(on, t);
      const meter = status.meters?.[0];
      if (typeof meter?.power === 'number' && meter.is_valid !== false) {
        this.store.record(metricKey(this.code, 'power'), t, meter.power);
      }
    } catch (err) {
      this.lastError = (err as Error).message;
      this.log.warnThrottled('poll', `lettura di ${this.cfg.host} fallita`, err);
    }
  }

  /** Accende o spegne; restituisce lo stato confermato dal dispositivo. */
  async turn(on: boolean): Promise<boolean> {
    this.commands++;
    try {
      const url = `http://${this.cfg.host}/relay/0?turn=${on ? 'on' : 'off'}`;
      const res = (await this.fetcher(url, this.cfg.timeout_ms)) as { ison?: boolean };
      if (typeof res.ison !== 'boolean') throw new Error('risposta senza lo stato del relè');
      this.recordOutput(res.ison, Date.now());
      return res.ison;
    } finally {
      this.commands++;
    }
  }

  private recordOutput(on: boolean, t: number): void {
    this.store.record(metricKey(this.code, 'output'), t, on ? 1 : 0, { label: on ? 'Accesa' : 'Spenta' });
    this.lastSuccess = Date.now();
    this.lastError = null;
  }
}

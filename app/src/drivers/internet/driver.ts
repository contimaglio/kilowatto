/**
 * Qualità della connessione internet: una richiesta DNS ogni `interval_sec`, a turno sui server
 * configurati (circa 0,4 MB al giorno ogni 30 s).
 * - latenza: tempo di risposta;
 * - jitter: differenza dalla latenza precedente dello stesso server;
 * - richieste perse: 0 o 100 per campione, la media nel tempo è la percentuale;
 * - stato della linea: "assente" solo se falliscono anche le verifiche immediate.
 *
 * Il driver risulta online finché riesce a misurare, anche con la linea assente: niente alert
 * "dispositivo offline" (scelta dell'utente: nessuna notifica Telegram per internet).
 */
import type { AlertsConfig, InternetDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey } from '../../metrics.js';
import type { Store } from '../../store.js';
import type { Driver, DriverStatus } from '../types.js';
import { dnsProbe, type Probe } from './dns-probe.js';

/** Verifiche immediate dopo una richiesta persa, prima di dichiarare la linea assente. */
const CONFIRMATIONS = 2;

export const LINE_DOWN = 0;
export const LINE_UP = 1;

export class InternetDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private busy: Promise<void> | null = null;
  private next = 0;
  private up: boolean | null = null;
  private readonly lastLatency = new Map<string, number>();
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: InternetDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
    private readonly probe: Probe = dnsProbe,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`internet:${cfg.code}`);
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'internet-dns',
      name: this.name,
      metrics: [
        { code: 'latency', name: 'Latenza internet', unit: 'ms', kind: 'gauge', agg: 'avg', min: 0, max: 60_000 },
        { code: 'jitter', name: 'Jitter internet', unit: 'ms', kind: 'gauge', agg: 'avg', min: 0, max: 60_000 },
        { code: 'loss', name: 'Richieste perse', unit: '%', kind: 'gauge', agg: 'avg', min: 0, max: 100 },
        { code: 'line_status', name: 'Connessione internet', kind: 'state', agg: 'none', min: 0, max: 1 },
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
    await this.busy;
  }

  private schedule(): void {
    if (!this.running) return;
    const period = this.cfg.interval_sec * 1000;
    const delay = period - (Date.now() % period);
    this.timer = setTimeout(async () => {
      this.busy = this.poll(Math.round(Date.now() / 1000) * 1000);
      await this.busy;
      this.schedule();
    }, delay);
  }

  /** Una richiesta al prossimo server della lista. */
  private async ask(): Promise<{ server: string; ms: number | null }> {
    const server = this.cfg.servers[this.next++ % this.cfg.servers.length]!;
    return { server, ms: await this.probe(server, this.cfg.query, this.cfg.timeout_ms) };
  }

  /** Esegue una misura. Esportato per i test. */
  async poll(t: number): Promise<void> {
    const { server, ms } = await this.ask();
    const key = (code: string) => metricKey(this.code, code);
    this.store.record(key('loss'), t, ms === null ? 100 : 0);
    if (ms !== null) {
      this.store.record(key('latency'), t, round1(ms));
      const prev = this.lastLatency.get(server);
      if (prev !== undefined) this.store.record(key('jitter'), t, round1(Math.abs(ms - prev)));
      this.lastLatency.set(server, ms);
    }

    let up = ms !== null;
    // A linea già assente basta la richiesta normale: niente verifiche a ogni giro.
    for (let i = 0; !up && this.up !== false && i < CONFIRMATIONS; i++) up = (await this.ask()).ms !== null;
    if (this.up !== up) {
      this.up = up;
      this.log.info(up ? 'linea attiva' : 'linea assente');
      // Dopo un'interruzione il confronto con la latenza di prima non è jitter.
      if (!up) this.lastLatency.clear();
    }
    this.store.record(key('line_status'), t, up ? LINE_UP : LINE_DOWN, { label: up ? 'Attiva' : 'Assente' });
    this.lastSuccess = Date.now();
    this.lastError = up ? null : 'nessuna risposta dai server DNS';
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;

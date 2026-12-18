/**
 * Shelly H&T Gen1 (spec §3.3): acquisizione in push.
 * Il dispositivo, a ogni risveglio, chiama GET /ingest/ht?hum=..&temp=..&id=shellyht-XXXXXX
 * (action "Report sensor values"). Si salvano solo i valori ricevuti.
 */
import type { AlertsConfig, ShellyHtDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey } from '../../metrics.js';
import type { Store } from '../../store.js';
import type { Driver, DriverStatus } from '../types.js';

export interface HtQuery {
  id?: string;
  temp?: string;
  hum?: string;
}

export type IngestResult = 'ok' | 'invalid';

export class ShellyHtDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: ShellyHtDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`shelly-ht:${cfg.code}`);
  }

  get shellyId(): string {
    return this.cfg.shelly_id;
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'shelly-gen1-ht',
      name: this.name,
      metrics: [
        { code: 'temperature', name: `Temperatura ${this.name}`, unit: '°C', kind: 'gauge', agg: 'avg', min: -40, max: 80 },
        { code: 'humidity', name: `Umidità ${this.name}`, unit: '%', kind: 'gauge', agg: 'avg', min: 0, max: 100 },
      ],
    };
  }

  status(): DriverStatus {
    return {
      lastSuccess: this.lastSuccess,
      lastError: this.lastError,
      offlineAfterMs: this.cfg.expected_interval_min * this.alerts.offline.push_intervals * 60_000,
    };
  }

  start(): void {
    /* push: nessun ciclo */
  }

  async stop(): Promise<void> {
    /* niente da fermare */
  }

  ingest(q: HtQuery, t = Date.now()): IngestResult {
    const temp = parseNum(q.temp);
    const hum = parseNum(q.hum);
    if (temp === null && hum === null) {
      this.lastError = 'report senza temp/hum validi';
      this.log.warnThrottled('invalid', `report non valido: ${JSON.stringify(q)}`);
      return 'invalid';
    }
    const ts = Math.round(t / 1000) * 1000;
    let ok = false;
    if (temp !== null) ok = this.store.record(metricKey(this.code, 'temperature'), ts, temp) || ok;
    if (hum !== null) ok = this.store.record(metricKey(this.code, 'humidity'), ts, hum) || ok;
    if (!ok) return 'invalid';
    this.lastSuccess = Date.now();
    this.lastError = null;
    return 'ok';
  }
}

function parseNum(v: string | undefined): number | null {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

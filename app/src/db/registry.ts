/**
 * Registry di dispositivi e metriche: all'avvio crea/aggiorna le righe di `device` e `metric`
 * a partire dalle definizioni dei driver e mantiene la mappa chiave → id.
 */
import type pg from 'pg';
import { metricKey, type MetricDef } from '../metrics.js';

export interface RegisteredMetric {
  id: number;
  deviceCode: string;
  def: MetricDef;
}

export interface DeviceRegistration {
  code: string;
  driver: string;
  name: string;
  metrics: MetricDef[];
}

export class Registry {
  private byKey = new Map<string, RegisteredMetric>();
  private byId = new Map<number, RegisteredMetric & { key: string }>();

  /** Registrazione in memoria (test, o prima che il DB sia disponibile). */
  add(key: string, m: RegisteredMetric): void {
    this.byKey.set(key, m);
    this.byId.set(m.id, { ...m, key });
  }

  get(key: string): RegisteredMetric | undefined {
    return this.byKey.get(key);
  }

  require(key: string): RegisteredMetric {
    const m = this.byKey.get(key);
    if (!m) throw new Error(`metrica non registrata: ${key}`);
    return m;
  }

  byMetricId(id: number): (RegisteredMetric & { key: string }) | undefined {
    return this.byId.get(id);
  }

  all(): Array<RegisteredMetric & { key: string }> {
    return [...this.byId.values()];
  }

  async sync(pool: pg.Pool, devices: DeviceRegistration[]): Promise<void> {
    for (const d of devices) {
      const dev = await pool.query<{ id: number }>(
        `INSERT INTO device (code, driver, name) VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET driver = EXCLUDED.driver, name = EXCLUDED.name
         RETURNING id`,
        [d.code, d.driver, d.name],
      );
      const deviceId = dev.rows[0]!.id;
      for (const m of d.metrics) {
        const res = await pool.query<{ id: number }>(
          `INSERT INTO metric (device_id, code, name, unit, kind, agg) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (device_id, code) DO UPDATE
             SET name = EXCLUDED.name, unit = EXCLUDED.unit, kind = EXCLUDED.kind, agg = EXCLUDED.agg
           RETURNING id`,
          [deviceId, m.code, m.name, m.unit ?? null, m.kind, m.agg],
        );
        this.add(metricKey(d.code, m.code), { id: res.rows[0]!.id, deviceCode: d.code, def: m });
      }
    }
  }
}

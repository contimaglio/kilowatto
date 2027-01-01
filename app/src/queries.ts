/**
 * Query di lettura per l'API: serie storiche (DB + buffer non ancora scritto), KPI, eventi.
 */
import type pg from 'pg';
import type { Registry, RegisteredMetric } from './db/registry.js';
import { metricKey } from './metrics.js';
import type { Store } from './store.js';
import { zonedParts, zonedToUtc } from './time.js';
import {
  batteryCycles,
  computeKpi,
  counterDeltas,
  sumDeltas,
  type CounterBucket,
  type EnergyDeltas,
  type Kpi,
} from './compute/kpi.js';

export type Step = 'raw' | '5m' | '1h' | '1d';
const STEP_TABLE: Record<Exclude<Step, 'raw'>, string> = { '5m': 'agg_5m', '1h': 'agg_1h', '1d': 'agg_1d' };
const STEP_MS: Record<Exclude<Step, 'raw'>, number> = { '5m': 300_000, '1h': 3600_000, '1d': 86_400_000 };

/** Aggregazione automatica in base all'ampiezza (spec §8.2, vista Storico). */
export function autoStep(fromMs: number, toMs: number): Step {
  const span = toMs - fromMs;
  if (span <= 6 * 3600_000) return 'raw';
  if (span <= 7 * 86_400_000) return '5m';
  if (span <= 92 * 86_400_000) return '1h';
  return '1d';
}

/** [t, valore, min, max] — min/max solo per le serie aggregate dei gauge. */
export type SeriesPoint = [number, number] | [number, number, number, number];

export interface SeriesResult {
  key: string;
  name: string;
  unit: string | null;
  kind: string;
  agg: string;
  points: SeriesPoint[];
}

export type Period = 'day' | 'month' | 'year';

export interface KpiRow {
  t: number;
  kpi: Kpi;
  consumers: Record<string, number | null>;
}

export interface KpiResult {
  period: Period;
  date: string;
  from: string;
  to: string;
  variant: 'A' | 'B';
  totals: Kpi & { cycles: number | null; consumers: Record<string, number | null> };
  series: KpiRow[];
}

/** Mezzanotte locale (UTC ms) del giorno y-m-d; gestisce overflow di mese/giorno. */
export function localMidnight(y: number, m: number, d: number, tz: string): number {
  const norm = new Date(Date.UTC(y, m - 1, d));
  return zonedToUtc(
    { year: norm.getUTCFullYear(), month: norm.getUTCMonth() + 1, day: norm.getUTCDate(), hour: 0, minute: 0, second: 0 },
    tz,
  ).date.getTime();
}

export function periodRange(period: Period, date: string, tz: string): { from: number; to: number } {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(date);
  if (!m) throw new Error('data non valida (atteso YYYY-MM-DD)');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3] ?? 1);
  if (period === 'day') return { from: localMidnight(y, mo, d, tz), to: localMidnight(y, mo, d + 1, tz) };
  if (period === 'month') return { from: localMidnight(y, mo, 1, tz), to: localMidnight(y, mo + 1, 1, tz) };
  return { from: localMidnight(y, 1, 1, tz), to: localMidnight(y + 1, 1, 1, tz) };
}

export class QueryService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly registry: Registry,
    private readonly store: Store,
    private readonly tz: string,
    private readonly inverterCode: string | null,
    private readonly yieldIncludesBattery: boolean,
  ) {}

  async series(keys: string[], from: number, to: number, step: Step): Promise<SeriesResult[]> {
    const out: SeriesResult[] = [];
    for (const key of keys) {
      const m = this.registry.get(key);
      if (!m || m.def.kind === 'state') continue;
      const points = step === 'raw' ? await this.rawSeries(m, from, to) : await this.aggSeries(m, from, to, step);
      out.push({ key, name: m.def.name, unit: m.def.unit ?? null, kind: m.def.kind, agg: m.def.agg, points });
    }
    return out;
  }

  private async rawSeries(m: RegisteredMetric, from: number, to: number): Promise<SeriesPoint[]> {
    const res = await this.pool.query<{ t: Date; v: number }>(
      'SELECT time AS t, value AS v FROM measurement WHERE metric_id = $1 AND time >= $2 AND time <= $3 ORDER BY time',
      [m.id, new Date(from), new Date(to)],
    );
    const map = new Map<number, number>();
    for (const r of res.rows) map.set(r.t.getTime(), r.v);
    for (const p of this.store.pending(m.id, from, to)) map.set(p.t, p.v);
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => [t, v]);
  }

  private async aggSeries(m: RegisteredMetric, from: number, to: number, step: Exclude<Step, 'raw'>): Promise<SeriesPoint[]> {
    const table = STEP_TABLE[step];
    // Per i contatori serve anche il bucket precedente (delta = last − last precedente).
    const qFrom = m.def.agg === 'delta' ? from - STEP_MS[step] * 1.1 : from;
    const res = await this.pool.query<{
      bucket: Date;
      avg: number;
      min: number;
      max: number;
      sum: number;
      first: number;
      last: number;
      sin_avg: number;
      cos_avg: number;
    }>(
      `SELECT bucket, avg, min, max, sum, first, last, sin_avg, cos_avg FROM ${table}
       WHERE metric_id = $1 AND bucket >= $2 AND bucket < $3 ORDER BY bucket`,
      [m.id, new Date(qFrom), new Date(to)],
    );
    switch (m.def.agg) {
      case 'delta': {
        const rows: CounterBucket[] = res.rows.map((r) => ({ bucket: r.bucket.getTime(), first: r.first, last: r.last }));
        return counterDeltas(rows, STEP_MS[step] * 1.1)
          .filter((d) => d.bucket >= from)
          .map((d) => [d.bucket, round(d.delta, 3)]);
      }
      case 'sum':
        return res.rows.map((r) => [r.bucket.getTime(), round(r.sum, 2)]);
      case 'circular':
        return res.rows.map((r) => [r.bucket.getTime(), round(circularMean(r.sin_avg, r.cos_avg), 0)]);
      default:
        return res.rows.map((r) => [r.bucket.getTime(), round(r.avg, 2), round(r.min, 2), round(r.max, 2)]);
    }
  }

  /** Ultimi 5000 eventi del periodo, compresi quelli non ancora scritti sul DB; con `key` solo quelli di una metrica. */
  async events(from: number, to: number, key?: string): Promise<Array<{ t: number; key: string; name: string; value: number; label: string | null }>> {
    const metricId = key === undefined ? null : this.registry.get(key)?.id;
    if (metricId === undefined) return [];
    const res = await this.pool.query<{ t: Date; metric_id: number; value: number; label: string | null }>(
      `SELECT time AS t, metric_id, value, label FROM event
       WHERE time >= $1 AND time <= $2 AND ($3::smallint IS NULL OR metric_id = $3::smallint)
       ORDER BY time DESC LIMIT 5000`,
      [new Date(from), new Date(to), metricId],
    );
    // Un evento può comparire in entrambi se il flush finisce durante la lettura.
    const rows = new Map(res.rows.map((r) => [`${r.metric_id}:${r.t.getTime()}`, r]));
    for (const e of this.store.pendingEvents(metricId, from, to)) {
      rows.set(`${e.metricId}:${e.t}`, { t: new Date(e.t), metric_id: e.metricId, value: e.v, label: e.label });
    }
    // Eventi di metriche non più acquisite (es. le impostazioni della batteria lette per qualche
    // giorno ogni minuto): restano nel DB ma non si mostrano.
    return [...rows.values()].sort((a, b) => b.t.getTime() - a.t.getTime()).flatMap((r) => {
      const m = this.registry.byMetricId(r.metric_id);
      return m ? [{ t: r.t.getTime(), key: m.key, name: m.def.name, value: r.value, label: r.label }] : [];
    });
  }

  /** Contatori dei sottocontatori (Shelly EM): chiave → nome. */
  consumerCounters(): Array<{ key: string; name: string }> {
    return this.registry
      .all()
      .filter((m) => m.def.kind === 'counter' && m.key.endsWith('_energy'))
      .map((m) => ({ key: m.key, name: m.def.name.replace(/^Energia /, '') }));
  }

  async kpi(period: Period, date: string, batteryCapacityKwh: number | undefined): Promise<KpiResult> {
    const { from, to } = periodRange(period, date, this.tz);
    const step: '1h' | '1d' = period === 'day' ? '1h' : '1d';
    const inv = this.inverterCode;
    const k = (code: string) => (inv ? metricKey(inv, code) : '');
    const counterKeys = {
      yield: k('total_yield'),
      exported: k('grid_export_total'),
      imported: k('grid_import_total'),
      charged: k('battery_charge_total'),
      discharged: k('battery_discharge_total'),
    };
    const consumers = this.consumerCounters();
    const deltaMaps = new Map<string, Map<number, number>>();
    for (const key of [...Object.values(counterKeys), ...consumers.map((c) => c.key)]) {
      if (!key || !this.registry.get(key)) continue;
      const [series] = await this.series([key], from, to, step);
      deltaMaps.set(key, new Map((series?.points ?? []).map((p) => [p[0], p[1]])));
    }
    // ∫ P_DC: media del bucket × durata del bucket
    const pvKey = k('pv_power');
    const pvMap = new Map<number, number>();
    if (pvKey && this.registry.get(pvKey)) {
      const [pv] = await this.series([pvKey], from, to, step);
      for (const p of pv?.points ?? []) pvMap.set(p[0], (p[1] * this.bucketHours(p[0], step)) / 1000);
    }

    const buckets = new Set<number>();
    for (const m of deltaMaps.values()) for (const t of m.keys()) buckets.add(t);
    const get = (key: string, t: number) => deltaMaps.get(key)?.get(t) ?? null;
    let rows = [...buckets]
      .sort((a, b) => a - b)
      .map((t) => ({
        t,
        deltas: {
          yield: get(counterKeys.yield, t),
          exported: get(counterKeys.exported, t),
          imported: get(counterKeys.imported, t),
          charged: get(counterKeys.charged, t),
          discharged: get(counterKeys.discharged, t),
          pvIntegral: pvMap.get(t) ?? null,
        } satisfies EnergyDeltas,
        consumers: Object.fromEntries(consumers.map((c) => [c.key, get(c.key, t)])),
      }));

    if (period === 'year') rows = this.groupByMonth(rows, consumers.map((c) => c.key));

    const series: KpiRow[] = rows.map((r) => ({ t: r.t, kpi: computeKpi(r.deltas, this.yieldIncludesBattery), consumers: r.consumers }));
    const total = sumDeltas(rows.map((r) => r.deltas));
    const totalKpi = computeKpi(total, this.yieldIncludesBattery);
    const totalConsumers: Record<string, number | null> = {};
    for (const c of consumers) {
      const vals = rows.map((r) => r.consumers[c.key]).filter((v): v is number => v !== null && v !== undefined);
      totalConsumers[c.key] = vals.length ? round(vals.reduce((a, b) => a + b, 0), 3) : null;
    }
    return {
      period,
      date,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      variant: this.yieldIncludesBattery ? 'B' : 'A',
      totals: { ...totalKpi, cycles: batteryCycles(total.discharged, batteryCapacityKwh), consumers: totalConsumers },
      series,
    };
  }

  private bucketHours(t: number, step: '1h' | '1d'): number {
    if (step === '1h') return 1;
    const p = zonedParts(t, this.tz);
    return (localMidnight(p.year, p.month, p.day + 1, this.tz) - t) / 3600_000;
  }

  private groupByMonth<T extends { t: number; deltas: EnergyDeltas; consumers: Record<string, number | null> }>(
    rows: T[],
    consumerKeys: string[],
  ): Array<{ t: number; deltas: EnergyDeltas; consumers: Record<string, number | null> }> {
    const groups = new Map<number, T[]>();
    for (const r of rows) {
      const p = zonedParts(r.t, this.tz);
      const key = localMidnight(p.year, p.month, 1, this.tz);
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([t, list]) => ({
        t,
        deltas: sumDeltas(list.map((r) => r.deltas)),
        consumers: Object.fromEntries(
          consumerKeys.map((key) => {
            const vals = list.map((r) => r.consumers[key]).filter((v): v is number => v !== null && v !== undefined);
            return [key, vals.length ? vals.reduce((a, b) => a + b, 0) : null];
          }),
        ),
      }));
  }
}

/** Media circolare (gradi, 0–360) dalle medie di seno e coseno. */
export function circularMean(sinAvg: number, cosAvg: number): number {
  const deg = (Math.atan2(sinAvg, cosAvg) * 180) / Math.PI;
  return (deg + 360) % 360;
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

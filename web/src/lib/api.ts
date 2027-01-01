/** Tipi e chiamate verso il backend (app/src/api/server.ts). */

export interface LiveValue {
  t: number;
  v: number;
  label?: string;
}

export interface Flows {
  pvToHouse: number;
  pvToBattery: number;
  pvToGrid: number;
  batteryToHouse: number;
  gridToHouse: number;
  gridToBattery: number;
}

export interface DeviceState {
  code: string;
  name: string;
  online: boolean;
  lastSuccess: number | null;
  lastError: string | null;
}

export interface ActiveAlert {
  id: string;
  since: number;
  message: string;
}

export interface BatteryInfo {
  capacityKwh?: number;
  maxSoc?: number;
  minSoc?: number;
  workingModeLabel?: string;
}

export interface Live {
  t: number;
  values: Record<string, LiveValue>;
  flows: Flows | null;
  info: Record<string, unknown>;
  devices: DeviceState[];
  alerts: ActiveAlert[];
  backup: { time: number; ok: boolean; message: string | null; bytes: number | null } | null;
  buffer: { pending: number; lastFlushAt: number | null; lastFlushError: string | null };
}

export interface MetricMeta {
  key: string;
  device: string;
  code: string;
  name: string;
  unit: string | null;
  kind: 'gauge' | 'counter' | 'state';
  agg: string;
}

export interface Meta {
  timezone: string;
  inverter: string | null;
  variant: 'A' | 'B';
  gridImportThresholdW: number;
  stringDeviationPct: number;
  stringMinPvW: number;
  telegramConfigured: boolean;
  devices: Array<{ code: string; name: string; driver: string }>;
  metrics: MetricMeta[];
  consumers: Array<{ key: string; name: string }>;
}

export type SeriesPoint = [number, number] | [number, number, number, number];

export interface Series {
  key: string;
  name: string;
  unit: string | null;
  kind: string;
  agg: string;
  points: SeriesPoint[];
}

export interface SeriesResponse {
  step: 'raw' | '5m' | '1h' | '1d';
  from: number;
  to: number;
  series: Series[];
}

export interface Kpi {
  production: number | null;
  exported: number | null;
  imported: number | null;
  charged: number | null;
  discharged: number | null;
  consumption: number | null;
  selfConsumptionPct: number | null;
  selfSufficiencyPct: number | null;
}

export interface KpiResponse {
  period: 'day' | 'month' | 'year';
  date: string;
  from: string;
  to: string;
  variant: 'A' | 'B';
  totals: Kpi & { cycles: number | null; consumers: Record<string, number | null> };
  series: Array<{ t: number; kpi: Kpi; consumers: Record<string, number | null> }>;
}

export interface EventRow {
  t: number;
  key: string;
  name: string;
  value: number;
  label: string | null;
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* corpo non JSON */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

async function post<T>(url: string, data?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

export const api = {
  telegramTest: () => post<{ ok: true }>('/api/telegram/test'),
  setRelay: (code: string, on: boolean) => post<{ on: boolean; t: number }>(`/api/relay/${encodeURIComponent(code)}`, { on }),
  setThermostat: (code: string, command: { setpoint: number } | { resume: true }) =>
    post<Live>(`/api/thermostat/${encodeURIComponent(code)}`, command),
  meta: () => get<Meta>('/api/meta'),
  live: () => get<Live>('/api/live'),
  series: (metrics: string[], from: number, to: number, step = 'auto') =>
    get<SeriesResponse>(
      `/api/series?metrics=${encodeURIComponent(metrics.join(','))}&from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}&step=${step}`,
    ),
  kpi: (period: 'day' | 'month' | 'year', date: string) => get<KpiResponse>(`/api/kpi?period=${period}&date=${date}`),
  events: (from: number, to: number, metric?: string) =>
    get<EventRow[]>(
      `/api/events?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}${metric ? `&metric=${encodeURIComponent(metric)}` : ''}`,
    ),
};

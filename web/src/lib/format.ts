/** Formattazione numeri e date (it-IT, Europe/Rome). */
export const TZ = 'Europe/Rome';

const nf = (digits: number) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: digits, minimumFractionDigits: digits });
const nf0 = nf(0);
const nf1 = nf(1);
const nf2 = nf(2);

export function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return (digits === 0 ? nf0 : digits === 1 ? nf1 : digits === 2 ? nf2 : nf(digits)).format(v);
}

/** Potenza: W sotto 1 kW, kW sopra. */
export function fmtPower(w: number | null | undefined): string {
  if (w === null || w === undefined || !Number.isFinite(w)) return '—';
  return Math.abs(w) >= 1000 ? `${fmtNum(w / 1000, 2)} kW` : `${fmtNum(w, 0)} W`;
}

export function fmtEnergy(kwh: number | null | undefined): string {
  if (kwh === null || kwh === undefined || !Number.isFinite(kwh)) return '—';
  return Math.abs(kwh) >= 1000 ? `${fmtNum(kwh / 1000, 2)} MWh` : `${fmtNum(kwh, kwh < 10 ? 2 : 1)} kWh`;
}

export function fmtPct(p: number | null | undefined): string {
  return p === null || p === undefined ? '—' : `${fmtNum(p, 0)} %`;
}

export function fmtValue(v: number | null | undefined, unit: string | null): string {
  if (unit === 'W') return fmtPower(v);
  if (unit === 'kWh') return fmtEnergy(v);
  const digits = unit === '%' || unit === '°' ? 0 : unit === 'A' ? 2 : 1;
  return v === null || v === undefined ? '—' : `${fmtNum(v, digits)}${unit ? (unit === '°' ? '°' : ` ${unit}`) : ''}`;
}

const dtf = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('it-IT', { timeZone: TZ, ...o });
const fTime = dtf({ hour: '2-digit', minute: '2-digit' });
const fDate = dtf({ day: '2-digit', month: '2-digit', year: 'numeric' });
const fDateTime = dtf({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fDay = dtf({ weekday: 'short', day: 'numeric', month: 'short' });
const fMonth = dtf({ month: 'long', year: 'numeric' });
const fMonthShort = dtf({ month: 'short' });

export const fmtTime = (t: number) => fTime.format(t);
export const fmtDate = (t: number) => fDate.format(t);
export const fmtDateTime = (t: number) => fDateTime.format(t);
export const fmtDay = (t: number) => fDay.format(t);
export const fmtMonth = (t: number) => fMonth.format(t);
export const fmtMonthShort = (t: number) => fMonthShort.format(t);

export function ago(t: number | null | undefined, now = Date.now()): string {
  if (!t) return 'mai';
  const s = Math.round((now - t) / 1000);
  if (s < 60) return `${s} s fa`;
  if (s < 3600) return `${Math.round(s / 60)} min fa`;
  if (s < 86400) return `${Math.round(s / 3600)} h fa`;
  return fmtDateTime(t);
}

/** Durata: "45 s", "12 min", "3 h 5 min". */
export function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
}

/** Data locale YYYY-MM-DD. */
export function isoDate(t: number): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  return p;
}

/** Sposta una data YYYY-MM-DD di n giorni / mesi / anni. */
export function shiftDate(date: string, unit: 'day' | 'month' | 'year', n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (unit === 'day') dt.setUTCDate(dt.getUTCDate() + n);
  if (unit === 'month') dt.setUTCMonth(dt.getUTCMonth() + n, 1);
  if (unit === 'year') dt.setUTCFullYear(dt.getUTCFullYear() + n, 0, 1);
  return dt.toISOString().slice(0, 10);
}

/** Ore di accensione della TV ricavate dagli eventi di stato (1 = accesa, 0 = spenta). */
import { isoDate, shiftDate, TZ } from './format';
import { outages, type Outage } from './outages';

/** Periodi di accensione, i più recenti per primi: stessa logica delle interruzioni, a stati invertiti. */
export function onPeriods(events: Array<{ t: number; value: number }>): Outage[] {
  return outages(events.map((e) => ({ t: e.t, value: e.value === 1 ? 0 : 1 })));
}

/** Mezzanotte italiana della data. Il cambio d'ora è alle 01:00 UTC, quindi lo scarto è già quello giusto. */
function midnight(date: string): number {
  const utc = Date.parse(`${date}T00:00:00Z`);
  const hours = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(utc));
  return utc - hours * 3600_000;
}

/** Ore di accensione di ciascuno degli ultimi `days` giorni, oggi per ultimo. */
export function hoursByDay(periods: Outage[], days: number, now: number): Array<{ t: number; hours: number }> {
  const today = isoDate(now);
  return Array.from({ length: days }, (_, i) => {
    const date = shiftDate(today, 'day', i - days + 1);
    const from = midnight(date);
    const to = midnight(shiftDate(date, 'day', 1));
    const ms = periods.reduce((sum, p) => sum + Math.max(0, Math.min(p.to ?? now, to) - Math.max(p.from, from)), 0);
    return { t: from, hours: ms / 3600_000 };
  });
}

/** Nomi leggibili degli id più comuni; gli altri si mostrano come li dà la TV. */
const APP_NAMES: Record<string, string> = {
  netflix: 'Netflix',
  'youtube.leanback.v4': 'YouTube',
  amazon: 'Prime Video',
  'com.disney.disneyplus-prod': 'Disney+',
  'com.apple.appletv': 'Apple TV',
  'com.webos.app.livetv': 'TV in diretta',
  'com.webos.app.home': 'Schermata iniziale',
  'com.webos.app.browser': 'Browser',
};
export function appName(id: string): string {
  const hdmi = /^com\.webos\.app\.hdmi(\d)$/.exec(id);
  return hdmi ? `HDMI ${hdmi[1]}` : (APP_NAMES[id] ?? id);
}

/** Periodi di utilizzo di ogni app (valore 0 = nessuna app, TV spenta). */
export function appPeriods(events: Array<{ t: number; value: number; label: string | null }>): Map<string, Outage[]> {
  const out = new Map<string, Outage[]>();
  const list = [...events].sort((a, b) => a.t - b.t);
  list.forEach((e, i) => {
    if (e.value === 0 || !e.label) return;
    const name = appName(e.label);
    out.set(name, [...(out.get(name) ?? []), { from: e.t, to: list[i + 1]?.t ?? null }]);
  });
  return out;
}

/** Serie impilate: le `top` app più usate, poi "Altro" (app minori e ore senza app nota). */
export function appSeries(apps: Map<string, Outage[]>, totals: number[], days: number, now: number, top = 5): Array<{ label: string; values: number[] }> {
  const all = [...apps]
    .map(([label, periods]) => ({ label, values: hoursByDay(periods, days, now).map((d) => d.hours) }))
    .map((s) => ({ ...s, sum: s.values.reduce((a, b) => a + b, 0) }))
    .filter((s) => s.sum > 0)
    .sort((a, b) => b.sum - a.sum)
    .slice(0, top);
  const other = totals.map((h, i) => {
    const rest = h - all.reduce((a, s) => a + s.values[i]!, 0);
    return rest > 1 / 120 ? rest : 0; // sotto 30 s è solo arrotondamento
  });
  const out = all.map(({ label, values }) => ({ label, values }));
  return other.some((h) => h > 0) ? [...out, { label: 'Altro', values: other }] : out;
}

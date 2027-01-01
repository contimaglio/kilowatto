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

/**
 * Utilità per fusi orari senza dipendenze esterne (Intl).
 * Tutti i timestamp interni sono Date/UTC; Europe/Rome si usa per parsing e aggregazioni.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function zonedParts(t: number, tz: string): ZonedParts {
  const parts = dtf(tz).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** Offset (ms) del fuso `tz` all'istante `t`: ora locale − UTC. */
export function tzOffsetMs(t: number, tz: string): number {
  const p = zonedParts(t, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(t / 1000) * 1000;
}

export interface ZonedToUtcResult {
  date: Date;
  /** true se l'ora locale esiste due volte (cambio d'ora di ottobre): si sceglie la prima occorrenza. */
  ambiguous: boolean;
  /** true se l'ora locale non esiste (cambio d'ora di marzo). */
  nonexistent: boolean;
}

/** Converte un'ora locale del fuso `tz` nell'istante UTC corrispondente. */
export function zonedToUtc(p: ZonedParts, tz: string): ZonedToUtcResult {
  const naive = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const H14 = 14 * 3600_000;
  const offsets = [...new Set([tzOffsetMs(naive - H14, tz), tzOffsetMs(naive + H14, tz)])];
  const valid = offsets
    .map((o) => naive - o)
    .filter((t) => tzOffsetMs(t, tz) === naive - t)
    .sort((a, b) => a - b);
  if (valid.length === 0) {
    // ora inesistente: si applica l'offset precedente al salto
    return { date: new Date(naive - tzOffsetMs(naive - H14, tz)), ambiguous: false, nonexistent: true };
  }
  return { date: new Date(valid[0]!), ambiguous: valid.length > 1, nonexistent: false };
}

/** Parsing del formato della Regione Toscana: "dd/MM/yyyy HH:mm:ss" in ora locale. */
export function parseItalianDateTime(s: string, tz = 'Europe/Rome'): ZonedToUtcResult | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s.trim());
  if (!m) return null;
  const [, dd, mm, yyyy, hh, mi, ss] = m;
  const parts: ZonedParts = {
    year: Number(yyyy),
    month: Number(mm),
    day: Number(dd),
    hour: Number(hh),
    minute: Number(mi),
    second: Number(ss ?? 0),
  };
  if (parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > 31 || parts.hour > 23 || parts.minute > 59) {
    return null;
  }
  return zonedToUtc(parts, tz);
}

/** Data locale (YYYY-MM-DD) di un istante nel fuso indicato. */
export function localDateString(t: number | Date, tz = 'Europe/Rome'): string {
  const p = zonedParts(typeof t === 'number' ? t : t.getTime(), tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Guardia NTP (spec §10): il Pi 4 non ha RTC. Finché l'orologio di sistema è precedente
 * alla data di build dell'immagine, l'ora non è affidabile e non si salva nulla.
 */
export function clockLooksValid(now = Date.now(), buildTime = process.env.BUILD_TIME): boolean {
  if (!buildTime) return true;
  const bt = Date.parse(buildTime);
  if (Number.isNaN(bt)) return true;
  return now >= bt;
}

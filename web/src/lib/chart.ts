/** Tipi e utilità condivisi dai componenti grafici. */
import type { Series } from './api';

export interface LineSeries {
  label: string;
  /** Nome della variabile CSS del colore, es. "--c-house". */
  color: string;
  values: (number | null)[];
  /** Area riempita sotto la linea (tenue). */
  fill?: boolean;
  /** Linea a gradini (serie sparse, es. H&T). */
  step?: boolean;
  /** Solo punti, senza linea (grandezze circolari come la direzione del vento). */
  dots?: boolean;
}

export interface BarSeries {
  label: string;
  color: string;
  values: (number | null)[];
}

/** Slot categoriali in ordine fisso. */
export const SERIES_COLORS = ['--c-house', '--c-grid', '--c-battery', '--c-pv', '--c-load-1', '--c-load-2', '--c-load-3'];
/** Il colore segue l'entità (FV, casa, batteria, rete), non la posizione nella lista. */
const ENTITY: Array<[RegExp, string]> = [
  [/\.(pv_power|ac_power|daily_yield|total_yield)$/, '--c-pv'],
  [/\.(house_power|other_power)$/, '--c-house'],
  [/\.(battery_\w+|soc)$/, '--c-battery'],
  [/\.(grid_power|grid_export_total|grid_import_total)$/, '--c-grid'],
];
export function entityColors(keys: string[]): string[] {
  const fixed = keys.map((k) => ENTITY.find(([re]) => re.test(k))?.[1]);
  const free = SERIES_COLORS.filter((c) => !fixed.includes(c));
  let n = 0;
  return fixed.map((c) => c ?? free[n++ % free.length]!);
}

export function cssVar(name: string): string {
  if (!name.startsWith('--')) return name;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

export function withAlpha(color: string, alpha: number): string {
  const c = color.trim();
  if (c.startsWith('#') && c.length === 7) {
    const a = Math.round(alpha * 255)
      .toString(16)
      .padStart(2, '0');
    return c + a;
  }
  return c;
}

/**
 * Allinea più serie sullo stesso asse x (unione dei timestamp), con null dove manca un valore.
 */
export function align(series: Series[]): { x: number[]; values: (number | null)[][] } {
  const xs = new Set<number>();
  for (const s of series) for (const p of s.points) xs.add(p[0]);
  const x = [...xs].sort((a, b) => a - b);
  const index = new Map(x.map((t, i) => [t, i]));
  const values = series.map((s) => {
    const arr: (number | null)[] = new Array(x.length).fill(null);
    for (const p of s.points) arr[index.get(p[0])!] = p[1];
    return arr;
  });
  return { x, values };
}

/**
 * Dopo align() ogni serie ha null anche dove a mancare è solo il campione (le sorgenti hanno
 * cadenze diverse: H&T ~10 min, stazione 15 min). Questi buchi diventano undefined, che uPlot
 * scavalca; restano null (linea interrotta) solo i buchi più lunghi di 3 volte la cadenza tipica
 * della serie, cioè i dati davvero mancanti.
 */
export function bridgeAlignmentGaps(x: number[], arr: (number | null)[]): (number | null | undefined)[] {
  const idx: number[] = [];
  arr.forEach((v, i) => {
    if (v !== null) idx.push(i);
  });
  if (idx.length < 2) return arr;
  const deltas = idx.slice(1).map((i, k) => x[i]! - x[idx[k]!]!).sort((a, b) => a - b);
  const maxGap = Math.max(deltas[Math.floor(deltas.length / 2)]! * 3, 120_000);
  const out: (number | null | undefined)[] = arr.slice();
  for (let k = 1; k < idx.length; k++) {
    const a = idx[k - 1]!;
    const b = idx[k]!;
    if (b - a > 1 && x[b]! - x[a]! <= maxGap) for (let i = a + 1; i < b; i++) out[i] = undefined;
  }
  return out;
}

/** Somme cumulate per le aree impilate. */
export function stack(values: (number | null)[][]): (number | null)[][] {
  const out: (number | null)[][] = [];
  values.forEach((arr, k) => {
    out.push(arr.map((v, i) => (v === null ? null : (k > 0 ? (out[k - 1]![i] ?? 0) : 0) + v)));
  });
  return out;
}

/** Tacche "belle" per un asse da 0 (o min) a max. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (max <= min) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  if (ticks[ticks.length - 1]! < max) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks;
}

export function axisLabel(v: number, unit: string | null): string {
  if (unit === 'W') return Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} kW` : `${v.toLocaleString('it-IT')} W`;
  return `${v.toLocaleString('it-IT', { maximumFractionDigits: 1 })}${unit ? (unit === '°' ? '°' : ` ${unit}`) : ''}`;
}

/** Nomi italiani per uPlot.fmtDate. */
export const IT_NAMES = {
  MMMM: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
  MMM: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'],
  WWWW: ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'],
  WWW: ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'],
};

const S = 1;
const MIN = 60;
const H = 3600;
const D = 86400;
/**
 * Etichette dell'asse del tempo (secondi), formato italiano a 24 ore.
 * Colonne: [incremento, formato, al cambio di anno, mese, giorno, ora, minuto, secondo, modo].
 */
export const X_VALUES: (string | number | null)[][] = [
  [D * 365, '{YYYY}', null, null, null, null, null, null, 1],
  [D * 28, '{MMM}', '\n{YYYY}', null, null, null, null, null, 1],
  [D, '{D} {MMM}', '\n{YYYY}', null, null, null, null, null, 1],
  [H, '{HH}:{mm}', '\n{D} {MMM} {YYYY}', null, '\n{D} {MMM}', null, null, null, 1],
  [MIN, '{HH}:{mm}', '\n{D} {MMM} {YYYY}', null, '\n{D} {MMM}', null, null, null, 1],
  [S, '{HH}:{mm}:{ss}', '\n{D} {MMM} {YYYY}', null, '\n{D} {MMM}', null, null, null, 1],
];

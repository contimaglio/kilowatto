/**
 * Definizioni delle metriche e validazione dei valori (spec §3.5).
 */
export type MetricKind = 'gauge' | 'counter' | 'state';
export type MetricAgg = 'avg' | 'sum' | 'circular' | 'delta' | 'none';

export interface MetricDef {
  code: string;
  name: string;
  unit?: string;
  kind: MetricKind;
  agg: MetricAgg;
  /** Range fisico ammesso: fuori range il valore viene scartato. */
  min?: number;
  max?: number;
  /**
   * Solo counter: incremento massimo plausibile per ora (nell'unità della metrica).
   * Il salto ammesso tra due letture è proporzionale al tempo trascorso, così dopo
   * un'interruzione lunga il contatore non resta bloccato.
   */
  maxRatePerHour?: number;
  /** Solo counter: si azzera ogni giorno (contatori "oggi" dell'inverter). */
  resetsDaily?: boolean;
}

/** Chiave globale di una metrica: "<device>.<metric>". */
export const metricKey = (deviceCode: string, metricCode: string): string => `${deviceCode}.${metricCode}`;

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/** Salto massimo ammesso per un contatore dopo `elapsedMs` (margine del 50 %, minimo 1 minuto). */
export function allowedCounterStep(def: MetricDef, elapsedMs: number): number | undefined {
  if (def.maxRatePerHour === undefined) return undefined;
  const hours = Math.max(elapsedMs, 60_000) / 3_600_000;
  return def.maxRatePerHour * hours * 1.5;
}

/**
 * Valida un valore rispetto alla definizione e, per i contatori, al valore precedente.
 * Un contatore che diminuisce è accettato solo se si azzera ogni giorno, oppure se riparte
 * da un valore piccolo (riavvio o reset del dispositivo).
 */
export function validateValue(
  def: MetricDef,
  value: number,
  prev?: { v: number; t: number },
  t: number = Date.now(),
): ValidationResult {
  if (!Number.isFinite(value)) return { ok: false, reason: 'valore non numerico' };
  if (def.min !== undefined && value < def.min) return { ok: false, reason: `sotto il minimo (${value} < ${def.min})` };
  if (def.max !== undefined && value > def.max) return { ok: false, reason: `sopra il massimo (${value} > ${def.max})` };
  if (def.kind === 'counter' && prev !== undefined) {
    const allowed = allowedCounterStep(def, t - prev.t);
    if (value < prev.v) {
      const restart = allowed !== undefined && value <= allowed;
      if (!def.resetsDaily && !restart) {
        return { ok: false, reason: `contatore in diminuzione (${prev.v} → ${value})` };
      }
    } else if (allowed !== undefined && value - prev.v > allowed) {
      return { ok: false, reason: `salto del contatore non plausibile (+${(value - prev.v).toFixed(3)})` };
    }
  }
  return { ok: true };
}

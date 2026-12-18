/**
 * KPI energetici (spec §4.3). Due varianti, scelte con kpi.yield_includes_battery:
 *  A (default) — 32106 = produzione FV:
 *     consumo = Δprodotta − Δimmessa + Δprelevata − (Δcaricata − Δscaricata)
 *     autoconsumo = (Δprodotta − Δimmessa) / Δprodotta
 *  B — 32106 = uscita AC dell'inverter (include la scarica della batteria):
 *     consumo = Δprodotta − Δimmessa + Δprelevata
 *     produzione FV ≈ ∫ P_DC dt
 *     autoconsumo = (produzione FV − Δimmessa) / produzione FV
 *  In entrambe: autosufficienza = (consumo − Δprelevata) / consumo
 */

export interface EnergyDeltas {
  /** Δ32106 (kWh) */
  yield: number | null;
  exported: number | null;
  imported: number | null;
  charged: number | null;
  discharged: number | null;
  /** ∫ potenza DC (kWh), usato nella variante B */
  pvIntegral: number | null;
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

const pct = (num: number, den: number): number | null => (den > 0 ? clamp((num / den) * 100, 0, 100) : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function computeKpi(d: EnergyDeltas, yieldIncludesBattery: boolean): Kpi {
  const { yield: y, exported: ex, imported: im, charged: ch, discharged: dis } = d;
  let consumption: number | null = null;
  let production: number | null = null;
  if (y !== null && ex !== null && im !== null) {
    if (yieldIncludesBattery) {
      consumption = y - ex + im;
      production = d.pvIntegral;
    } else if (ch !== null && dis !== null) {
      consumption = y - ex + im - (ch - dis);
      production = y;
    }
  }
  if (consumption !== null) consumption = Math.max(0, consumption);
  const selfConsumptionPct = production !== null && ex !== null ? pct(production - ex, production) : null;
  const selfSufficiencyPct = consumption !== null && im !== null ? pct(consumption - im, consumption) : null;
  return {
    production,
    exported: ex,
    imported: im,
    charged: ch,
    discharged: dis,
    consumption,
    selfConsumptionPct,
    selfSufficiencyPct,
  };
}

/** Somma più periodi (es. i giorni di un mese) e ricalcola le percentuali. */
export function sumDeltas(list: EnergyDeltas[]): EnergyDeltas {
  const add = (k: keyof EnergyDeltas) => {
    const vals = list.map((d) => d[k]).filter((v): v is number => v !== null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  return {
    yield: add('yield'),
    exported: add('exported'),
    imported: add('imported'),
    charged: add('charged'),
    discharged: add('discharged'),
    pvIntegral: add('pvIntegral'),
  };
}

/** Cicli equivalenti della batteria = energia scaricata / capacità nominale. */
export function batteryCycles(discharged: number | null, capacityKwh: number | undefined): number | null {
  if (discharged === null || !capacityKwh) return null;
  return discharged / capacityKwh;
}

/**
 * Delta di un contatore per bucket, a partire dall'ultimo valore di ogni bucket:
 * delta = last(bucket) − last(bucket precedente) se il precedente è contiguo e il valore non è
 * diminuito; altrimenti last − first dentro il bucket (primo giorno, buchi, reset del contatore).
 */
export interface CounterBucket {
  bucket: number;
  first: number;
  last: number;
}

export function counterDeltas(rows: CounterBucket[], maxGapMs: number): Array<{ bucket: number; delta: number }> {
  const sorted = [...rows].sort((a, b) => a.bucket - b.bucket);
  return sorted.map((r, i) => {
    const prev = i > 0 ? sorted[i - 1] : undefined;
    let delta = r.last - r.first;
    if (prev && r.bucket - prev.bucket <= maxGapMs && r.last >= prev.last) delta = r.last - prev.last;
    return { bucket: r.bucket, delta: Math.max(0, delta) };
  });
}

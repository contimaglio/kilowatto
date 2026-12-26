/** Interruzioni della linea ricavate dagli eventi di stato (0 = assente, 1 = attiva). */
export interface Outage {
  from: number;
  /** null = ancora in corso. */
  to: number | null;
}

/** Le più recenti per prime. */
export function outages(events: Array<{ t: number; value: number }>): Outage[] {
  const out: Outage[] = [];
  let from: number | null = null;
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    if (e.value === 0) from ??= e.t;
    else if (from !== null) {
      out.push({ from, to: e.t });
      from = null;
    }
  }
  if (from !== null) out.push({ from, to: null });
  return out.reverse();
}

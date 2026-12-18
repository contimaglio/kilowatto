/**
 * Metriche calcolate (spec §4.1, §4.2). Funzioni pure, testate in test/derived.test.ts.
 */

/**
 * Consumo della casa = P_AC inverter − P_rete (P_rete > 0 in immissione).
 * La potenza della batteria NON si somma: è lato DC ed è già inclusa nella P_AC.
 * Piccoli valori negativi (letture non simultanee) vengono portati a 0.
 */
export function housePower(acPower: number, gridPower: number): number {
  return Math.max(0, acPower - gridPower);
}

/**
 * Flussi istantanei per il diagramma (W, tutti ≥ 0).
 * pv: potenza DC dai pannelli; battery: >0 carica; grid: >0 immissione.
 */
export interface Flows {
  pvToHouse: number;
  pvToBattery: number;
  pvToGrid: number;
  batteryToHouse: number;
  gridToHouse: number;
  gridToBattery: number;
}

export function computeFlows(pv: number, battery: number, grid: number, house: number): Flows {
  const pvPos = Math.max(0, pv);
  const charge = Math.max(0, battery);
  const discharge = Math.max(0, -battery);
  const exportW = Math.max(0, grid);
  const importW = Math.max(0, -grid);
  // La carica della batteria viene dal FV; l'eventuale eccedenza di carica arriva dalla rete.
  const pvToBattery = Math.min(pvPos, charge);
  const gridToBattery = Math.min(importW, charge - pvToBattery);
  const pvToGrid = Math.min(Math.max(0, pvPos - pvToBattery), exportW);
  const batteryToHouse = Math.min(discharge, house);
  const gridToHouse = Math.max(0, Math.min(importW - gridToBattery, house - batteryToHouse));
  const pvToHouse = Math.max(0, house - batteryToHouse - gridToHouse);
  return { pvToHouse, pvToBattery, pvToGrid, batteryToHouse, gridToHouse, gridToBattery };
}

export function stringPowers(v1: number, i1: number, v2: number, i2: number): { p1: number; p2: number } {
  return { p1: v1 * i1, p2: v2 * i2 };
}

/**
 * Scostamento % tra le due stringhe (identiche): |P1 − P2| / max(P1, P2) × 100.
 * Restituisce null se la produzione DC è sotto la soglia (il confronto non è significativo).
 */
export function stringDeviation(p1: number, p2: number, pvPower: number, minPvW: number): number | null {
  if (pvPower < minPvW) return null;
  const max = Math.max(p1, p2);
  if (max <= 0) return null;
  return (Math.abs(p1 - p2) / max) * 100;
}

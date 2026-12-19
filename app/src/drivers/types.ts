import type { DeviceRegistration } from '../db/registry.js';

export interface DriverStatus {
  /** Istante dell'ultima acquisizione riuscita (ms), null se mai. */
  lastSuccess: number | null;
  lastError: string | null;
  /** Dopo quanti ms senza dati il dispositivo è considerato offline. */
  offlineAfterMs: number;
}

export interface Driver {
  readonly code: string;
  readonly name: string;
  registration(): DeviceRegistration;
  start(): void;
  stop(): Promise<void>;
  status(): DriverStatus;
}

export function isOnline(s: DriverStatus, now = Date.now()): boolean {
  return s.lastSuccess !== null && now - s.lastSuccess <= s.offlineAfterMs;
}

/**
 * Potenza di un carico puro: un negativo piccolo (fino a `floorW`) è rumore di misura e diventa 0.
 * Un negativo più grande resta com'è: di solito vuol dire pinza montata al contrario (`invert`).
 */
export function clampLoadNoise(powerW: number, floorW: number): number {
  return powerW < 0 && powerW >= -floorW ? 0 : powerW;
}

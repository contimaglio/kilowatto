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

/**
 * Metriche derivate che combinano più dispositivi (spec §4.2):
 * altro consumo = media del consumo della casa nell'ultimo minuto − Σ potenze dei sottocontatori.
 * Registrate sotto lo pseudo-dispositivo "derived".
 */
import type { DeviceRegistration } from '../db/registry.js';
import { metricKey } from '../metrics.js';
import type { SampleEvent, Store } from '../store.js';

export const DERIVED_DEVICE = 'derived';

export class DerivedService {
  private houseSamples: Array<{ t: number; v: number }> = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly onSample = (e: SampleEvent) => {
    if (e.key === this.houseKey) {
      this.houseSamples.push({ t: e.t, v: e.v });
      const cutoff = e.t - 5 * 60_000;
      while (this.houseSamples.length && this.houseSamples[0]!.t < cutoff) this.houseSamples.shift();
    }
  };

  constructor(
    private readonly store: Store,
    private readonly houseKey: string | null,
    private readonly submeterPowerKeys: string[],
  ) {}

  registration(): DeviceRegistration {
    return {
      code: DERIVED_DEVICE,
      driver: 'derived',
      name: 'Metriche calcolate',
      metrics: [{ code: 'other_power', name: 'Altro consumo', unit: 'W', kind: 'gauge', agg: 'avg', min: 0, max: 25000 }],
    };
  }

  start(): void {
    if (!this.houseKey || this.submeterPowerKeys.length === 0) return;
    this.store.on('sample', this.onSample);
    const schedule = () => {
      // 5 s dopo il minuto, così le letture degli Shelly del minuto sono già arrivate.
      const delay = 60_000 - (Date.now() % 60_000) + 5_000;
      this.timer = setTimeout(() => {
        this.compute(Math.floor(Date.now() / 60_000) * 60_000);
        schedule();
      }, delay);
    };
    schedule();
  }

  stop(): void {
    this.store.off('sample', this.onSample);
    if (this.timer) clearTimeout(this.timer);
  }

  /** Calcola "altro consumo" per il minuto che termina a `t`. Esportato per i test. */
  compute(t: number): number | null {
    const window = this.houseSamples.filter((s) => s.t > t - 60_000 && s.t <= t);
    if (window.length === 0) return null;
    const houseAvg = window.reduce((s, x) => s + x.v, 0) / window.length;
    let sub = 0;
    for (const key of this.submeterPowerKeys) {
      const v = this.store.getLive(key);
      if (!v || t - v.t > 120_000) return null; // sottocontatore senza dati recenti: niente calcolo
      sub += Math.max(0, v.v);
    }
    const other = Math.max(0, houseAvg - sub);
    this.store.record(metricKey(DERIVED_DEVICE, 'other_power'), t, Math.round(other));
    return other;
  }
}

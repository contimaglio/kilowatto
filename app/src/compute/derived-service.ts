/**
 * Metriche derivate che combinano più dispositivi (spec §4.2):
 * altro consumo = media del consumo della casa nel minuto − Σ medie dei sottocontatori nello stesso minuto.
 * Registrate sotto lo pseudo-dispositivo "derived".
 *
 * Perché le medie e non l'ultima lettura: forno e piano a induzione alternano 1 kW e pochi W ogni
 * pochi secondi. Togliere da una media di un minuto una lettura istantanea spostava il carico
 * in "altro" (o lo faceva diventare negativo, poi tagliato a 0): errore sistematico verso l'alto.
 * Con le medie sulla stessa finestra resta solo lo sfasamento di qualche secondo tra le letture,
 * che si compensa; per questo il taglio a 0 si fa solo sul risultato finale.
 */
import type { DeviceRegistration } from '../db/registry.js';
import { metricKey } from '../metrics.js';
import type { SampleEvent, Store } from '../store.js';

export const DERIVED_DEVICE = 'derived';

const WINDOW_MS = 60_000;
const BUFFER_MS = 5 * 60_000;
/** Sottocontatore senza letture nel minuto: si usa l'ultima, se non più vecchia di così. */
const MAX_LIVE_AGE_MS = 120_000;

type Sample = { t: number; v: number };

export class DerivedService {
  private readonly samples = new Map<string, Sample[]>();
  private timer: NodeJS.Timeout | null = null;
  private readonly onSample = (e: SampleEvent) => {
    const buf = this.samples.get(e.key);
    if (!buf) return;
    buf.push({ t: e.t, v: e.v });
    const cutoff = e.t - BUFFER_MS;
    while (buf.length && buf[0]!.t < cutoff) buf.shift();
  };

  constructor(
    private readonly store: Store,
    private readonly houseKey: string | null,
    private readonly submeterPowerKeys: string[],
  ) {
    if (houseKey) this.samples.set(houseKey, []);
    for (const key of submeterPowerKeys) this.samples.set(key, []);
  }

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
      // 5 s dopo il minuto, così le letture del minuto sono già arrivate.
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

  /** Media dei campioni di `key` nel minuto (t − 60 s, t]; undefined se non ce ne sono. */
  private windowAvg(key: string, t: number): number | undefined {
    const window = (this.samples.get(key) ?? []).filter((s) => s.t > t - WINDOW_MS && s.t <= t);
    if (window.length === 0) return undefined;
    return window.reduce((s, x) => s + x.v, 0) / window.length;
  }

  /** Calcola "altro consumo" per il minuto che termina a `t`. Esportato per i test. */
  compute(t: number): number | null {
    if (!this.houseKey) return null;
    const houseAvg = this.windowAvg(this.houseKey, t);
    if (houseAvg === undefined) return null;
    let sub = 0;
    for (const key of this.submeterPowerKeys) {
      let avg = this.windowAvg(key, t);
      if (avg === undefined) {
        // Contatore letto meno spesso del minuto (o una lettura persa): ultima lettura, se recente.
        const v = this.store.getLive(key);
        if (!v || t - v.t > MAX_LIVE_AGE_MS) return null; // senza dati recenti: niente calcolo
        avg = v.v;
      }
      sub += Math.max(0, avg);
    }
    const other = Math.max(0, houseAvg - sub);
    this.store.record(metricKey(DERIVED_DEVICE, 'other_power'), t, Math.round(other));
    return other;
  }
}

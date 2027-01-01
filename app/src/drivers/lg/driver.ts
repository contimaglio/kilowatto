/**
 * TV LG webOS: accesa o spenta, letta ogni `interval_sec` (spec §3.3d). Solo lettura.
 * - Una TV spenta di solito non risponde: due letture di fila senza connessione = spenta.
 *   Una sola non basta, perché il Wi-Fi può cadere per qualche secondo.
 * - Spenta e scollegata dalla rete non si distinguono, quindi per la TV non c'è mai
 *   l'alert "dispositivo offline".
 * - Se la TV rifiuta la chiave, ogni tentativo può far comparire la richiesta sullo schermo:
 *   si riprova solo dopo un'ora.
 */
import type { LgTvDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey } from '../../metrics.js';
import type { Store } from '../../store.js';
import type { Driver, DriverStatus } from '../types.js';
import { readTvOn, TvKeyRejected, TvUnreachable } from './webos.js';

const KEY_RETRY_MS = 3600_000;
/** Letture di fila senza connessione prima di considerarla spenta. */
const MISSES_FOR_OFF = 2;

export type PowerReader = (host: string, key: string, timeoutMs: number) => Promise<boolean>;

export class LgTvDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private busy: Promise<void> | null = null;
  private misses = 0;
  private firstMissAt = 0;
  private retryAt = 0;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: LgTvDeviceConfig,
    private readonly store: Store,
    private readonly read: PowerReader = readTvOn,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`lg-tv:${cfg.code}`);
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'lg-webos',
      name: this.name,
      metrics: [{ code: 'on', name: this.name, kind: 'state', agg: 'none', min: 0, max: 1 }],
    };
  }

  status(): DriverStatus {
    return { lastSuccess: this.lastSuccess, lastError: this.lastError, offlineAfterMs: Infinity };
  }

  start(): void {
    if (!this.cfg.host || !this.cfg.key) {
      this.lastError = 'non configurata: servono LG_TV_HOST e LG_TV_KEY in .env';
      this.log.warn(this.lastError);
      return;
    }
    this.running = true;
    this.schedule();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    await this.busy;
  }

  private schedule(): void {
    if (!this.running) return;
    const period = this.cfg.interval_sec * 1000;
    const delay = period - (Date.now() % period);
    this.timer = setTimeout(async () => {
      this.busy = this.poll(Math.round(Date.now() / 1000) * 1000);
      await this.busy;
      this.schedule();
    }, delay);
  }

  /** Esegue una lettura. Esportato per i test. */
  async poll(t: number): Promise<void> {
    if (t < this.retryAt) return;
    try {
      const on = await this.read(this.cfg.host, this.cfg.key, this.cfg.timeout_ms);
      this.misses = 0;
      this.recordState(on, t);
    } catch (err) {
      if (err instanceof TvUnreachable) {
        if (this.misses++ === 0) this.firstMissAt = t;
        // Lo spegnimento risale alla prima lettura mancata.
        if (this.misses === MISSES_FOR_OFF) this.recordState(false, this.firstMissAt);
        else if (this.misses > MISSES_FOR_OFF) this.recordState(false, t);
        return;
      }
      this.misses = 0;
      if (err instanceof TvKeyRejected) this.retryAt = t + KEY_RETRY_MS;
      this.lastError = (err as Error).message;
      this.log.warnThrottled('poll', `lettura di ${this.cfg.host} fallita`, err);
    }
  }

  private recordState(on: boolean, t: number): void {
    this.store.record(metricKey(this.code, 'on'), t, on ? 1 : 0, { label: on ? 'Accesa' : 'Spenta' });
    this.lastSuccess = Date.now();
    this.lastError = null;
  }
}

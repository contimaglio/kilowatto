/**
 * Surplus fotovoltaico → pompa di calore (spec §4.4): con la batteria carica e un'immissione in
 * rete che dura, alza la temperatura richiesta dei termostati rispetto al programma.
 *
 * Usa solo il comando a tempo dei termostati: se kilowatto si ferma, tornano da soli al programma.
 * Le scelte dell'utente hanno la precedenza: un termostato comandato a mano non si tocca, e se
 * l'aumento viene annullato a mano non si ripete fino al giorno dopo.
 */
import { formatDuration } from '../alerts/startup.js';
import type { Notifier } from '../alerts/telegram.js';
import type { SurplusConfig } from '../config.js';
import type { DeviceRegistration } from '../db/registry.js';
import { createLogger } from '../logger.js';
import { metricKey } from '../metrics.js';
import type { SampleEvent, Store } from '../store.js';
import { localDateString } from '../time.js';

const log = createLogger('surplus');
const fmtC = (c: number | undefined) => (c === undefined ? '—' : `${c.toLocaleString('it-IT', { minimumFractionDigits: 1 })} °C`);
const fmtW = (w: number) => `${(w / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} kW`;

export const SURPLUS_DEVICE = 'surplus';

const TICK_MS = 30_000;
/** Dati più vecchi di così non valgono per decidere. */
const MAX_AGE_MS = 3 * 60_000;
/** Un buco più lungo nelle letture dell'inverter fa ripartire il conteggio. */
const MAX_GAP_MS = 60_000;
const RETRY_MS = 5 * 60_000;
/** Il ritorno al programma entro questo margine dalla scadenza è la scadenza, non un annullamento. */
const EXPIRY_MARGIN_MS = 3 * 60_000;
/** Codici di `mode` del driver dei termostati. */
const MODE_PROGRAM = 1;
const MODE_TIMED = 2;

export interface Thermostat {
  readonly code: string;
  readonly name: string;
  setTimed(setpoint: number): Promise<void>;
  resumeProgram(): Promise<void>;
}

interface Boost {
  target: number;
  at: number;
  minutes: number;
}

interface Sample {
  t: number;
  grid: number;
  /** Produzione meno consumo della casa: positivo = avanza energia, anche se va in batteria. */
  balance: number;
}

export class SurplusService {
  private samples: Sample[] = [];
  private activeSince: number | null = null;
  /** Piani già annunciati su Telegram in questa attivazione: un comando ripetuto non si notifica. */
  private readonly announced = new Set<string>();
  private readonly boosts = new Map<string, Boost>();
  private readonly retryAt = new Map<string, number>();
  /** Termostati in cui l'utente ha annullato l'aumento → giorno in cui vale. */
  private readonly cancelled = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private readonly onSample = (e: SampleEvent) => this.handle(e);

  constructor(
    private readonly cfg: SurplusConfig,
    private readonly store: Store,
    private readonly inverter: string,
    private readonly thermostats: Thermostat[],
    private readonly tz: string,
    private readonly notifier: Notifier | null = null,
  ) {}

  registration(): DeviceRegistration {
    return {
      code: SURPLUS_DEVICE,
      driver: 'surplus',
      name: 'Surplus fotovoltaico',
      metrics: [{ code: 'active', name: 'Surplus alla pompa di calore', kind: 'state', agg: 'none', min: 0, max: 1 }],
    };
  }

  start(): void {
    this.store.on('sample', this.onSample);
    this.publish(Date.now());
    this.timer = setInterval(() => {
      this.running ??= this.tick(Date.now())
        .catch((err) => log.warnThrottled('tick', 'controllo del surplus fallito', err))
        .finally(() => (this.running = null));
    }, TICK_MS);
  }

  /** I termostati tornano da soli al programma: qui non si inviano comandi. */
  stop(): void {
    this.store.off('sample', this.onSample);
    if (this.timer) clearInterval(this.timer);
  }

  /** La potenza di rete e quella della batteria arrivano nella stessa lettura dell'inverter. */
  private handle(e: SampleEvent): void {
    if (e.key !== metricKey(this.inverter, 'house_power')) return;
    const pv = this.fresh(this.inverter, 'pv_power', e.t);
    const grid = this.fresh(this.inverter, 'grid_power', e.t);
    if (pv === undefined || grid === undefined) return;
    const last = this.samples.at(-1);
    if (last && e.t - last.t > MAX_GAP_MS) this.samples = [];
    this.samples.push({ t: e.t, grid, balance: pv - e.v });
    const keep = Math.max(this.cfg.start_min, this.cfg.stop_min) * 60_000 + MAX_GAP_MS;
    while (this.samples[0]!.t < e.t - keep) this.samples.shift();
  }

  private fresh(device: string, code: string, now: number): number | undefined {
    const v = this.store.getLive(metricKey(device, code));
    return v && now - v.t <= MAX_AGE_MS ? v.v : undefined;
  }

  /** Letture degli ultimi `minutes`, o null se non coprono tutto il periodo fino a ora. */
  private window(minutes: number, now: number): Sample[] | null {
    const from = now - minutes * 60_000;
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || !last || first.t > from || now - last.t > MAX_GAP_MS) return null;
    return this.samples.filter((s) => s.t >= from);
  }

  private canStart(now: number): boolean {
    const soc = this.fresh(this.inverter, 'soc', now);
    if (soc === undefined || soc < this.cfg.start_soc_pct) return false;
    return this.window(this.cfg.start_min, now)?.every((s) => s.grid > this.cfg.start_export_w) ?? false;
  }

  /** La casa consuma in media più di quanto produce: il resto verrebbe dalla batteria o dalla rete. */
  private stopReason(now: number): string | null {
    if (now - this.activeSince! < this.cfg.min_on_min * 60_000) return null;
    const w = this.window(this.cfg.stop_min, now);
    if (!w) return now - (this.samples.at(-1)?.t ?? 0) > this.cfg.stop_min * 60_000 ? "l'inverter non dà letture" : null;
    return w.reduce((sum, s) => sum + s.balance, 0) / w.length < 0 ? 'la casa consuma più della produzione' : null;
  }

  /** Un passo di controllo. Esportato per i test. */
  async tick(now: number): Promise<void> {
    for (const th of this.thermostats) this.checkBoost(th, now);
    const since = this.activeSince;
    let reason = since === null ? null : this.stopReason(now);
    if (reason) this.activeSince = null;
    if (this.activeSince !== null || this.canStart(now)) {
      for (const th of this.thermostats) await this.raise(th, now);
      // Aumenti tutti annullati, o piani già caldi alla scadenza: non c'è più niente di attivo.
      if (this.boosts.size === 0) {
        if (since !== null) reason = 'aumento annullato a mano, oppure scaduto con la casa già calda';
        this.activeSince = null;
      }
      this.notifyRaised(now);
    } else {
      for (const th of this.thermostats) await this.restore(th, now);
    }
    if (since !== null && reason) this.notifyStopped(since, reason, now);
    this.publish(now);
  }

  /** Un messaggio all'inizio; un altro solo se un piano si aggiunge dopo. */
  private notifyRaised(now: number): void {
    const added = this.thermostats.filter((th) => this.boosts.has(th.code) && !this.announced.has(th.code));
    if (!added.length) return;
    for (const th of added) this.announced.add(th.code);
    const grid = this.fresh(this.inverter, 'grid_power', now);
    const soc = this.fresh(this.inverter, 'soc', now);
    this.notify(
      [
        '☀️ Surplus fotovoltaico: temperatura alzata.',
        ...added.map((th) => `${th.name}: richiesti ${fmtC(this.boosts.get(th.code)!.target)}, ora ${fmtC(this.fresh(th.code, 'temperature', now))}.`),
        ...(grid !== undefined && soc !== undefined ? [`Immissione ${fmtW(Math.max(0, grid))}, batteria ${Math.round(soc)} %.`] : []),
      ].join('\n'),
    );
  }

  private notifyStopped(since: number, reason: string, now: number): void {
    const floors = this.thermostats.filter((th) => this.announced.has(th.code));
    this.announced.clear();
    const pending = floors.filter((th) => this.boosts.has(th.code));
    this.notify(
      [
        `🌙 Surplus fotovoltaico finito dopo ${formatDuration(now - since)}: ${reason}.`,
        ...floors.map((th) => `${th.name}: ora ${fmtC(this.fresh(th.code, 'temperature', now))}.`),
        ...(pending.length ? [`⚠️ ${pending.map((th) => th.name).join(', ')}: ritorno al programma non riuscito, riprovo. L'aumento scade comunque da solo.`] : []),
      ].join('\n'),
    );
  }

  /** Senza attendere l'invio: Telegram lento non deve ritardare i comandi. */
  private notify(text: string): void {
    log.info(text);
    if (this.cfg.notify) void this.notifier?.send(text);
  }

  /** Aumento scaduto, annullato o sostituito dall'utente: non è più nostro. */
  private checkBoost(th: Thermostat, now: number): void {
    const boost = this.boosts.get(th.code);
    if (!boost) return;
    const mode = this.fresh(th.code, 'mode', now);
    const setpoint = this.fresh(th.code, 'setpoint', now);
    if (mode === undefined || setpoint === undefined) return; // cloud assente: si riprova al prossimo giro
    if (mode === MODE_TIMED && setpoint === boost.target) return;
    this.boosts.delete(th.code);
    const expired = mode === MODE_PROGRAM && now - boost.at >= boost.minutes * 60_000 - EXPIRY_MARGIN_MS;
    if (!expired) {
      this.cancelled.set(th.code, localDateString(now, this.tz));
      log.info(`${th.name}: comando dell'utente, nessun altro aumento per oggi`);
    }
  }

  private async raise(th: Thermostat, now: number): Promise<void> {
    if (this.boosts.has(th.code) || now < (this.retryAt.get(th.code) ?? 0)) return;
    if (this.cancelled.get(th.code) === localDateString(now, this.tz)) return;
    if (this.fresh(th.code, 'mode', now) !== MODE_PROGRAM) return;
    const info = this.store.infoSnapshot()[`${th.code}.thermostat`] as { season?: string; timedMinutes?: number | null } | undefined;
    if (info?.season !== 'heat' || !info.timedMinutes) return;
    const setpoint = this.fresh(th.code, 'setpoint', now);
    const temperature = this.fresh(th.code, 'temperature', now);
    if (setpoint === undefined || temperature === undefined) return;
    const target = Math.floor(Math.min(setpoint + this.cfg.raise_c, this.cfg.max_c) * 2) / 2;
    // Già abbastanza caldo: l'aumento non farebbe partire la pompa di calore.
    if (target <= setpoint || temperature >= target) return;
    try {
      await th.setTimed(target);
      this.boosts.set(th.code, { target, at: now, minutes: info.timedMinutes });
      this.activeSince ??= now;
      log.info(`${th.name}: ${setpoint} → ${target} °C con il surplus`);
    } catch (err) {
      this.retryAt.set(th.code, now + RETRY_MS);
      log.warnThrottled(`raise:${th.code}`, `${th.name}: aumento non riuscito`, err);
    }
  }

  private async restore(th: Thermostat, now: number): Promise<void> {
    if (!this.boosts.has(th.code) || now < (this.retryAt.get(th.code) ?? 0)) return;
    try {
      await th.resumeProgram();
      this.boosts.delete(th.code);
    } catch (err) {
      // Nel peggiore dei casi l'aumento scade da solo.
      this.retryAt.set(th.code, now + RETRY_MS);
      log.warnThrottled(`restore:${th.code}`, `${th.name}: ritorno al programma non riuscito`, err);
    }
  }

  private publish(now: number): void {
    const active = this.activeSince !== null;
    this.store.record(metricKey(SURPLUS_DEVICE, 'active'), now, active ? 1 : 0, { label: active ? 'Attivo' : 'In attesa' });
    this.store.setInfo(SURPLUS_DEVICE, {
      since: this.activeSince,
      thermostats: [...this.boosts.keys()],
      startExportW: this.cfg.start_export_w,
      startMin: this.cfg.start_min,
      startSocPct: this.cfg.start_soc_pct,
    });
  }
}

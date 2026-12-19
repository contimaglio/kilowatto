/**
 * Regole di alert (spec §9). Gli alert attivi sono esposti anche all'interfaccia.
 */
import { statfs } from 'node:fs/promises';
import type { AlertsConfig } from '../config.js';
import type { Registry } from '../db/registry.js';
import type { ActiveAlert } from '../api/server.js';
import { isOnline, type Driver } from '../drivers/types.js';
import { createLogger } from '../logger.js';
import { metricKey } from '../metrics.js';
import type { SampleEvent, Store } from '../store.js';
import { localDateString } from '../time.js';
import type { Notifier } from './telegram.js';

const log = createLogger('alerts');
const fmtW = (w: number) => `${Math.round(w).toLocaleString('it-IT')} W`;
const fmtV = (v: number) => `${v.toFixed(1)} V`;

/** Sotto questo valore la lettura non è una tensione di rete (es. inverter in standby che riporta 0). */
const MIN_PLAUSIBLE_V = 100;

type VoltageDir = 'high' | 'low';

interface VoltageState {
  samples: Array<{ t: number; v: number }>;
  activeSince: number | null;
  avg: number | null;
}

interface GridState {
  below: number;
  active: boolean;
  since: number;
  lastNotified: number;
  releaseSince: number | null;
}

export interface AlertEngineOptions {
  inverterCode: string | null;
  /** Chiavi delle potenze dei sottocontatori, per indicare i carichi attivi. */
  submeterPowerKeys: string[];
  tz: string;
  diskPath?: string;
}

export class AlertEngine {
  private grid: GridState = { below: 0, active: false, since: 0, lastNotified: 0, releaseSince: null };
  private states = new Map<string, number>();
  private stringsAboveSince: number | null = null;
  private stringsLastSample = 0;
  private stringsAlertDay: string | null = null;
  private stringsActiveSince: number | null = null;
  private offline = new Map<string, number>();
  private voltage: Record<VoltageDir, VoltageState> = {
    high: { samples: [], activeSince: null, avg: null },
    low: { samples: [], activeSince: null, avg: null },
  };
  private backupFailure: ActiveAlert | null = null;
  private diskLow: ActiveAlert | null = null;
  private diskAlertDay: string | null = null;
  private timers: NodeJS.Timeout[] = [];
  private readonly startedAt = Date.now();
  private readonly onSample = (e: SampleEvent) => this.handle(e);

  constructor(
    private readonly cfg: AlertsConfig,
    private readonly store: Store,
    private readonly registry: Registry,
    private readonly drivers: Driver[],
    private readonly notifier: Notifier,
    private readonly opts: AlertEngineOptions,
  ) {}

  start(): void {
    // Stato iniziale degli allarmi dall'ultimo valore noto (evita notifiche ripetute a ogni riavvio).
    const inv = this.opts.inverterCode;
    if (inv) {
      for (const code of ['alarm_1', 'alarm_2', 'alarm_3', 'inverter_status']) {
        const v = this.store.getLive(metricKey(inv, code));
        if (v) this.states.set(code, v.v);
      }
    }
    this.store.on('sample', this.onSample);
    this.timers.push(setInterval(() => this.checkOffline(), 60_000));
    this.timers.push(setInterval(() => void this.checkDisk(), 6 * 3600_000));
    this.timers.push(setTimeout(() => void this.checkDisk(), 5 * 60_000));
  }

  stop(): void {
    this.store.off('sample', this.onSample);
    for (const t of this.timers) clearTimeout(t);
  }

  active(): ActiveAlert[] {
    const out: ActiveAlert[] = [];
    if (this.grid.active) out.push({ id: 'grid_import', since: this.grid.since, message: 'Prelievo dalla rete sopra soglia' });
    const inv = this.opts.inverterCode;
    for (const code of ['alarm_1', 'alarm_2', 'alarm_3']) {
      const v = this.states.get(code);
      if (v && inv) out.push({ id: code, since: this.store.getLive(metricKey(inv, code))?.t ?? 0, message: `Allarme inverter: ${this.label(code)}` });
    }
    const status = this.states.get('inverter_status');
    if (status !== undefined && !this.cfg.inverter_normal_states.includes(status)) {
      out.push({ id: 'inverter_status', since: 0, message: `Stato inverter anomalo: ${this.label('inverter_status')}` });
    }
    const vh = this.voltage.high;
    if (vh.activeSince) out.push({ id: 'voltage_high', since: vh.activeSince, message: `Tensione alta all'inverter (${fmtV(vh.avg ?? 0)})` });
    const vl = this.voltage.low;
    if (vl.activeSince) out.push({ id: 'voltage_low', since: vl.activeSince, message: `Tensione di rete bassa (${fmtV(vl.avg ?? 0)})` });
    if (this.stringsActiveSince) out.push({ id: 'strings', since: this.stringsActiveSince, message: 'Stringhe sbilanciate' });
    for (const [code, since] of this.offline) {
      const d = this.drivers.find((x) => x.code === code);
      out.push({ id: `offline:${code}`, since, message: `${d?.name ?? code} offline` });
    }
    if (this.backupFailure) out.push(this.backupFailure);
    if (this.diskLow) out.push(this.diskLow);
    return out;
  }

  private label(code: string): string {
    const inv = this.opts.inverterCode;
    return (inv && this.store.getLive(metricKey(inv, code))?.label) || String(this.states.get(code));
  }

  private notify(text: string): void {
    log.info(`alert: ${text}`);
    void this.notifier.send(text);
  }

  /** Gestione di un campione. Esportato per i test. */
  handle(e: SampleEvent): void {
    const inv = this.opts.inverterCode;
    if (!inv || !e.key.startsWith(`${inv}.`)) return;
    const code = e.key.slice(inv.length + 1);
    if (code === 'grid_power') this.onGrid(e.t, e.v);
    else if (code.startsWith('alarm_')) this.onAlarm(code, e.v, e.label);
    else if (code === 'inverter_status') this.onStatus(e.v, e.label);
    else if (code === 'string_deviation') this.onStrings(e.t, e.v);
    else if (code === 'inverter_voltage') this.onVoltage('high', e.t, e.v);
    else if (code === 'grid_voltage') this.onVoltage('low', e.t, e.v);
  }

  private loadsText(): string {
    const parts: string[] = [];
    const house = this.opts.inverterCode ? this.store.getLive(metricKey(this.opts.inverterCode, 'house_power')) : undefined;
    for (const key of this.opts.submeterPowerKeys) {
      const v = this.store.getLive(key);
      const name = this.registry.get(key)?.def.name.replace(/^Potenza /, '') ?? key;
      if (v && Date.now() - v.t < 180_000) parts.push(`${name} ${fmtW(v.v)}`);
    }
    return [
      house ? `Consumo casa: ${fmtW(house.v)}` : null,
      parts.length ? `Carichi misurati: ${parts.join(', ')}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private onGrid(t: number, v: number): void {
    const c = this.cfg.grid_import;
    const g = this.grid;
    const importW = -v;
    if (importW > c.threshold_w) {
      g.below++;
      g.releaseSince = null;
      if (!g.active && g.below >= c.consecutive) {
        g.active = true;
        g.since = t;
        g.lastNotified = t;
        this.notify(`⚠️ Prelievo dalla rete: ${fmtW(importW)} (soglia ${fmtW(c.threshold_w)}). Rischio distacco del contatore.\n${this.loadsText()}`);
      } else if (g.active && t - g.lastNotified >= c.repeat_min * 60_000) {
        g.lastNotified = t;
        this.notify(`⚠️ Prelievo ancora alto: ${fmtW(importW)}.\n${this.loadsText()}`);
      }
      return;
    }
    g.below = 0;
    if (!g.active) return;
    if (importW < c.release_w) {
      g.releaseSince ??= t;
      if (t - g.releaseSince >= c.release_sec * 1000) {
        g.active = false;
        g.releaseSince = null;
        this.notify(`✅ Prelievo dalla rete rientrato: ${fmtW(Math.max(0, importW))}.`);
      }
    } else {
      g.releaseSince = null;
    }
  }

  private onAlarm(code: string, v: number, label?: string): void {
    const prev = this.states.get(code);
    this.states.set(code, v);
    if (prev === v) return;
    if (v !== 0) this.notify(`🚨 Allarme inverter (${code.replace('alarm_', 'registro ')}): ${label ?? v}`);
    else if (prev !== undefined && prev !== 0) this.notify(`✅ Allarme inverter rientrato (${code.replace('alarm_', 'registro ')}).`);
  }

  private onStatus(v: number, label?: string): void {
    const prev = this.states.get('inverter_status');
    this.states.set('inverter_status', v);
    if (prev === v) return;
    const normal = (s: number) => this.cfg.inverter_normal_states.includes(s);
    if (!normal(v)) this.notify(`🚨 Stato inverter anomalo: ${label ?? v}`);
    else if (prev !== undefined && !normal(prev)) this.notify(`✅ Inverter di nuovo in uno stato normale: ${label ?? v}`);
  }

  private onStrings(t: number, deviationPct: number): void {
    const c = this.cfg.strings;
    // Buco nei campioni (produzione sotto soglia): si ricomincia a contare.
    if (t - this.stringsLastSample > 5 * 60_000) this.stringsAboveSince = null;
    this.stringsLastSample = t;
    if (deviationPct <= c.deviation_pct) {
      this.stringsAboveSince = null;
      this.stringsActiveSince = null;
      return;
    }
    this.stringsAboveSince ??= t;
    if (t - this.stringsAboveSince >= c.duration_min * 60_000) {
      this.stringsActiveSince ??= this.stringsAboveSince;
      const day = localDateString(t, this.opts.tz);
      if (this.stringsAlertDay !== day) {
        this.stringsAlertDay = day;
        this.notify(`⚡ Stringhe sbilanciate: scostamento ${deviationPct.toFixed(1)} % da oltre ${c.duration_min} min (soglia ${c.deviation_pct} %). Possibile ombra, sporcizia o guasto.`);
      }
    }
  }

  /**
   * Tensione fuori dai limiti sulla media mobile di `window_min` minuti. Alta: tensione
   * all'inverter; bassa: tensione al contatore. Una notifica all'ingresso e una al rientro
   * (con isteresi), nessun promemoria: la media su 10 min cambia lentamente.
   */
  private onVoltage(dir: VoltageDir, t: number, v: number): void {
    if (v < MIN_PLAUSIBLE_V) return;
    const c = this.cfg.voltage;
    const st = this.voltage[dir];
    const windowMs = c.window_min * 60_000;
    // Buco nei campioni (inverter offline o riavvio): la media ricomincia da capo.
    const last = st.samples[st.samples.length - 1];
    if (last && t - last.t > 5 * 60_000) st.samples = [];
    st.samples.push({ t, v });
    st.samples = st.samples.filter((s) => s.t > t - windowMs);
    // Media valida solo se copre quasi tutta la finestra (campioni al minuto: 10 campioni = 9 min).
    if (t - st.samples[0]!.t < windowMs - 90_000) return;
    const avg = st.samples.reduce((sum, s) => sum + s.v, 0) / st.samples.length;
    st.avg = avg;

    const outside = dir === 'high' ? avg > c.high_v : avg < c.low_v;
    const back = dir === 'high' ? avg < c.high_v - c.hysteresis_v : avg > c.low_v + c.hysteresis_v;
    const mins = `${c.window_min} min`;
    if (!st.activeSince && outside) {
      st.activeSince = t;
      this.notify(
        dir === 'high'
          ? `⚡ Tensione alta all'inverter: ${fmtV(avg)} di media negli ultimi ${mins} (soglia ${fmtV(c.high_v)}). Oltre 253 V di media l'inverter si stacca dalla rete (CEI 0-21).`
          : `⚡ Tensione di rete bassa: ${fmtV(avg)} di media negli ultimi ${mins} al contatore (soglia ${fmtV(c.low_v)}). Se si ripete, segnalalo al distributore.`,
      );
    } else if (st.activeSince && back) {
      st.activeSince = null;
      this.notify(`✅ Tensione ${dir === 'high' ? "all'inverter" : 'di rete'} rientrata: ${fmtV(avg)} di media negli ultimi ${mins}.`);
    }
  }

  /** Controllo dispositivi offline. Esportato per i test. */
  checkOffline(now = Date.now()): void {
    for (const d of this.drivers) {
      const s = d.status();
      const online = isOnline(s, now);
      const wasOffline = this.offline.has(d.code);
      // Prima dell'eventuale primo dato si concede il tempo di offline dall'avvio.
      const neverSeen = s.lastSuccess === null && now - this.startedAt < s.offlineAfterMs;
      if (!online && !wasOffline && !neverSeen) {
        this.offline.set(d.code, now);
        this.notify(`📴 ${d.name} offline${s.lastSuccess ? ` dalle ${new Date(s.lastSuccess).toLocaleTimeString('it-IT', { timeZone: this.opts.tz })}` : ''}${s.lastError ? ` (${s.lastError})` : ''}.`);
      } else if (online && wasOffline) {
        this.offline.delete(d.code);
        this.notify(`📶 ${d.name} di nuovo online.`);
      }
    }
  }

  backupResult(ok: boolean, message: string | null): void {
    if (ok) {
      this.backupFailure = null;
      return;
    }
    this.backupFailure = { id: 'backup', since: Date.now(), message: `Backup fallito: ${message ?? ''}` };
    this.notify(`💾 Backup fallito: ${message ?? 'errore sconosciuto'}`);
  }

  async checkDisk(): Promise<void> {
    try {
      const s = await statfs(this.opts.diskPath ?? '/');
      const freePct = (Number(s.bavail) / Number(s.blocks)) * 100;
      if (freePct >= this.cfg.disk_free_pct) {
        this.diskLow = null;
        return;
      }
      this.diskLow = { id: 'disk', since: Date.now(), message: `Spazio disco libero: ${freePct.toFixed(1)} %` };
      const day = localDateString(Date.now(), this.opts.tz);
      if (this.diskAlertDay !== day) {
        this.diskAlertDay = day;
        this.notify(`💽 Spazio disco in esaurimento: ${freePct.toFixed(1)} % libero (soglia ${this.cfg.disk_free_pct} %).`);
      }
    } catch (err) {
      log.warnThrottled('disk', 'controllo spazio disco fallito', err);
    }
  }
}

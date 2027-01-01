/**
 * Termostato Wi-Fi Vimar 02912 ("STW" nel cloud) attraverso il cloud Vimar View (spec §3.3c).
 * Il programma orario resta sul termostato. Il comando è sempre "manuale a tempo": scaduta la
 * durata impostata sul termostato, questo torna da solo al programma, anche se kilowatto è fermo.
 */
import type { AlertsConfig, VimarThermostatDeviceConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey } from '../../metrics.js';
import type { Store } from '../../store.js';
import type { Driver, DriverStatus } from '../types.js';
import { VimarAuthError, type VimarAccount } from './account.js';
import { VimarSession, type SocketFactory, type Status } from './session.js';

const STATES = [
  'SFE_State_AmbientTemperature',
  'SFE_State_AmbientSetpoint',
  'SFE_State_HVACMode',
  'SFE_State_ChangeOverMode',
  'SFE_State_OutStatus',
  'SFE_State_TimedManual',
] as const;

/** Valori del cloud → codice salvato ed etichetta. I codici finiscono nel DB: non cambiarli. */
const MODES: Record<string, [number, string]> = {
  Off: [0, 'Spento'],
  Auto: [1, 'Programma'],
  'Timed manual': [2, 'Manuale a tempo'],
  Manual: [3, 'Manuale'],
  Reduction: [4, 'Riduzione'],
  Absence: [5, 'Assenza'],
  Protection: [6, 'Protezione'],
};
const OUTPUTS: Record<string, [number, string]> = {
  Off: [0, 'Nessuna richiesta'],
  Heat: [1, 'Chiede caldo'],
  Cool: [2, 'Chiede freddo'],
};

/** Setpoint ammessi da kilowatto, più stretti di quelli del termostato (4–40 °C). */
export const LIMITS = { heat: { min: 15, max: 23 }, cool: { min: 23, max: 30 } } as const;

const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const CONFIRM_ATTEMPTS = 5;

/** Comando non ammesso nello stato attuale: non è stato inviato niente. */
export class CommandRefused extends Error {}

export class VimarThermostatDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private running = false;
  private session: VimarSession | null = null;
  private wake: (() => void) | null = null;
  private busy = false;
  private state: Status = {};
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: VimarThermostatDeviceConfig,
    private readonly store: Store,
    _alerts: AlertsConfig,
    private readonly account: VimarAccount,
    private readonly socket?: SocketFactory,
    private readonly confirmDelayMs = 1000,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`vimar:${cfg.code}`);
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'vimar-thermostat',
      name: this.name,
      metrics: [
        { code: 'temperature', name: `Temperatura ${this.name}`, unit: '°C', kind: 'gauge', agg: 'avg', min: 0, max: 45 },
        { code: 'setpoint', name: `Temperatura richiesta ${this.name}`, unit: '°C', kind: 'gauge', agg: 'avg', min: 0, max: 45 },
        { code: 'mode', name: `Modalità ${this.name}`, kind: 'state', agg: 'none' },
        { code: 'demand', name: `Richiesta ${this.name}`, kind: 'state', agg: 'none' },
      ],
    };
  }

  status(): DriverStatus {
    return { lastSuccess: this.lastSuccess, lastError: this.lastError, offlineAfterMs: this.cfg.offline_min * 60_000 };
  }

  start(): void {
    this.running = true;
    void this.loop();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.session?.close();
    this.wake?.();
  }

  private async loop(): Promise<void> {
    let retry = RETRY_MIN_MS;
    while (this.running) {
      const before = this.lastSuccess;
      let wait = 0;
      try {
        await this.serve();
      } catch (err) {
        this.lastError = (err as Error).message;
        this.log.warnThrottled('serve', 'termostato non leggibile dal cloud', err);
        // Accesso rifiutato: inutile insistere, l'account blocca comunque i nuovi login per un'ora.
        if (err instanceof VimarAuthError) wait = RETRY_MAX_MS;
      }
      retry = this.lastSuccess !== before ? RETRY_MIN_MS : Math.min(retry * 2, RETRY_MAX_MS);
      if (this.running) await this.pause(Math.max(wait, retry));
    }
  }

  /** Apre la sessione e legge a intervalli regolari finché la connessione resta aperta. */
  async serve(): Promise<void> {
    const duid = await this.account.duidOf(this.cfg.thermostat);
    const session = await VimarSession.open({
      duid,
      token: await this.account.token(),
      email: this.account.email,
      states: STATES,
      onStatus: (s) => this.onStatus(s),
      ...(this.socket ? { socket: this.socket } : {}),
    });
    this.session = session;
    try {
      let open = true;
      void session.closed.then(() => {
        open = false;
        // Solo se è ancora la sessione in uso: altrimenti si annullerebbe l'attesa prima del nuovo tentativo.
        if (this.session === session) this.wake?.();
      });
      if (!this.running) return;
      while (open && this.running) {
        await session.refresh();
        if (open && this.running) await this.pause(this.cfg.interval_sec * 1000);
      }
    } finally {
      this.session = null;
      session.close();
    }
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  private onStatus(s: Status): void {
    Object.assign(this.state, s);
    const t = Date.now();
    const gauge = (code: string, raw: string | undefined) => {
      if (raw !== undefined && raw.trim() !== '') this.store.record(metricKey(this.code, code), t, Number(raw));
    };
    const state = (code: string, raw: string | undefined, map: Record<string, [number, string]>) => {
      if (raw === undefined) return;
      const known = map[raw];
      if (known) this.store.record(metricKey(this.code, code), t, known[0], { label: known[1] });
      else this.log.warnThrottled(`${code}:${raw}`, `valore sconosciuto per ${code}: ${raw}`);
    };
    gauge('temperature', s.SFE_State_AmbientTemperature);
    gauge('setpoint', s.SFE_State_AmbientSetpoint);
    state('mode', s.SFE_State_HVACMode, MODES);
    state('demand', s.SFE_State_OutStatus, OUTPUTS);
    const season = this.season();
    this.store.setInfo(`${this.code}.thermostat`, {
      season,
      timedMinutes: Number(this.state.SFE_State_TimedManual) || null,
      ...LIMITS[season],
    });
    this.lastSuccess = t;
    this.lastError = null;
  }

  private season(): 'heat' | 'cool' {
    return this.state.SFE_State_ChangeOverMode === 'Cooling' ? 'cool' : 'heat';
  }

  /** Imposta una temperatura a tempo; poi il termostato torna da solo al programma. */
  async setTimed(setpoint: number): Promise<void> {
    const { min, max } = LIMITS[this.season()];
    if (!Number.isFinite(setpoint) || setpoint < min || setpoint > max || !Number.isInteger(setpoint * 2)) {
      throw new CommandRefused(`temperatura non valida: da ${min} a ${max} °C, a passi di 0,5`);
    }
    await this.send(
      [
        ['SFE_Cmd_HVACMode', 'Timed manual'],
        ['SFE_Cmd_AmbientSetpoint', setpoint.toFixed(1)],
      ],
      () => this.state.SFE_State_HVACMode === 'Timed manual' && Number(this.state.SFE_State_AmbientSetpoint) === setpoint,
    );
  }

  /** Annulla il comando a tempo. */
  async resumeProgram(): Promise<void> {
    await this.send([['SFE_Cmd_HVACMode', 'Auto']], () => this.state.SFE_State_HVACMode === 'Auto');
  }

  private async send(commands: Array<[string, string]>, confirmed: () => boolean): Promise<void> {
    const session = this.session;
    if (!session) throw new Error('termostato non collegato al cloud');
    if (this.busy) throw new CommandRefused('comando precedente ancora in corso');
    this.busy = true;
    try {
      await session.refresh();
      const mode = this.state.SFE_State_HVACMode ?? '';
      // Spento, assenza, manuale…: sono scelte fatte sul termostato, kilowatto non le scavalca.
      if (mode !== 'Auto' && mode !== 'Timed manual') {
        throw new CommandRefused(`il termostato è in modalità "${MODES[mode]?.[1] ?? mode}": riportalo al programma dall'app View`);
      }
      for (const [sfetype, value] of commands) await session.command(sfetype, value);
      for (let i = 0; i < CONFIRM_ATTEMPTS; i++) {
        await session.refresh();
        if (confirmed()) return;
        await new Promise((r) => setTimeout(r, this.confirmDelayMs));
      }
      throw new Error('comando inviato ma non confermato dal termostato');
    } finally {
      this.busy = false;
    }
  }
}

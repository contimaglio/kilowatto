/**
 * Driver dell'inverter Huawei (spec §3.1): un unico ciclo sequenziale ogni 10 s.
 * - ogni tick: gruppo "fast" (potenze) + consumo della casa;
 * - ogni 6 tick (1 min): gruppo "minute" (stringhe, SOC, stati...) + scostamento stringhe
 *   + impostazioni della batteria (ogni cambio diventa un evento);
 * - ogni 30 tick (5 min): contatori di energia.
 * Connessione persistente, riconnessione con backoff esponenziale 1 s → 60 s.
 */
import type { HuaweiDeviceConfig, AlertsConfig } from '../../config.js';
import type { DeviceRegistration } from '../../db/registry.js';
import { createLogger } from '../../logger.js';
import { metricKey } from '../../metrics.js';
import type { Store } from '../../store.js';
import { housePower, stringDeviation, stringPowers } from '../../compute/derived.js';
import type { Driver, DriverStatus } from '../types.js';
import { ModbusTcpClient } from './modbus-tcp.js';
import {
  BATTERY_SETTINGS_REGISTERS,
  DERIVED_METRICS,
  REGISTERS,
  SETTINGS_REGISTERS,
  decode,
  decodeBlock,
  labelFor,
  planReads,
  regLength,
  type ReadBlock,
  type RegGroup,
} from './registers.js';

const TICK_MS = 10_000;

export class HuaweiDriver implements Driver {
  readonly code: string;
  readonly name: string;
  private client: ModbusTcpClient;
  private plans: Record<RegGroup, ReadBlock[]>;
  private timer: NodeJS.Timeout | null = null;
  private tick = 0;
  private running = false;
  private busy: Promise<void> | null = null;
  private backoffMs = 1000;
  private nextConnectAt = 0;
  private settingsRead = false;
  private capacityKwh: number | undefined;
  private readonly settingsPlan: ReadBlock[] = planReads(BATTERY_SETTINGS_REGISTERS);
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private readonly log;

  constructor(
    private readonly cfg: HuaweiDeviceConfig,
    private readonly store: Store,
    private readonly alerts: AlertsConfig,
    clientFactory: (c: HuaweiDeviceConfig) => ModbusTcpClient = defaultClient,
  ) {
    this.code = cfg.code;
    this.name = cfg.name;
    this.log = createLogger(`huawei:${cfg.code}`);
    this.client = clientFactory(cfg);
    this.plans = {
      fast: planReads(REGISTERS.filter((r) => r.group === 'fast')),
      minute: planReads(REGISTERS.filter((r) => r.group === 'minute')),
      counter: planReads(REGISTERS.filter((r) => r.group === 'counter')),
    };
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'huawei-modbus',
      name: this.name,
      metrics: [...REGISTERS.map((r) => r.metric), ...BATTERY_SETTINGS_REGISTERS.map((r) => r.metric), ...DERIVED_METRICS],
    };
  }

  status(): DriverStatus {
    return {
      lastSuccess: this.lastSuccess,
      lastError: this.lastError,
      offlineAfterMs: this.alerts.offline.polling_min * 60_000,
    };
  }

  start(): void {
    this.running = true;
    // Allinea i tick ai multipli di 10 s per timestamp regolari.
    const delay = TICK_MS - (Date.now() % TICK_MS);
    this.timer = setTimeout(() => this.loop(), delay);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    await this.busy;
    this.client.close();
  }

  private loop(): void {
    if (!this.running) return;
    if (this.busy) {
      // Tick precedente ancora in corso (inverter lento o timeout): si salta questo.
      this.log.debug('tick saltato: lettura precedente ancora in corso');
    } else {
      const t = Math.round(Date.now() / 1000) * 1000;
      this.busy = this.runTick(t).finally(() => {
        this.busy = null;
      });
    }
    const delay = TICK_MS - (Date.now() % TICK_MS);
    this.timer = setTimeout(() => this.loop(), delay < 1000 ? delay + TICK_MS : delay);
  }

  /** Esegue un tick. Esportato per i test. */
  async runTick(t: number): Promise<void> {
    const n = this.tick++;
    try {
      if (!(await this.ensureConnected())) return;
      await this.readGroup('fast', t);
      this.computeHouse(t);
      if (n % 6 === 0) {
        await this.readGroup('minute', t);
        this.computeStrings(t);
        await this.readBatterySettings(t);
      }
      if (n % 30 === 0) await this.readGroup('counter', t);
      this.lastSuccess = Date.now();
      this.lastError = null;
      this.backoffMs = 1000;
    } catch (err) {
      this.lastError = (err as Error).message;
      this.log.warnThrottled('read', 'lettura fallita', err);
      this.client.close();
      this.scheduleReconnect();
    }
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.client.connected) return true;
    if (Date.now() < this.nextConnectAt) return false;
    try {
      await this.client.connect();
      this.log.info(`connesso a ${this.cfg.host}:${this.cfg.port} (unit ${this.cfg.unit_id})`);
      if (!this.settingsRead) await this.readSettings();
      return true;
    } catch (err) {
      this.lastError = (err as Error).message;
      this.log.warnThrottled('connect', `connessione a ${this.cfg.host}:${this.cfg.port} fallita`, err);
      this.scheduleReconnect();
      return false;
    }
  }

  private scheduleReconnect(): void {
    this.nextConnectAt = Date.now() + this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 60_000);
  }

  private async readGroup(group: RegGroup, t: number): Promise<void> {
    for (const block of this.plans[group]) {
      const regs = await this.client.readHoldingRegisters(block.address, block.quantity);
      for (const { reg, value } of decodeBlock(block, regs)) {
        const key = metricKey(this.code, reg.metric.code);
        if (reg.metric.kind === 'state') {
          this.store.record(key, t, value, { label: labelFor(reg.metric.code, value) });
        } else {
          this.store.record(key, t, round(value, 3));
        }
      }
    }
  }

  private live(code: string, t: number, maxAgeMs: number): number | undefined {
    const v = this.store.getLive(metricKey(this.code, code));
    return v && t - v.t <= maxAgeMs ? v.v : undefined;
  }

  private computeHouse(t: number): void {
    const ac = this.live('ac_power', t, 1000);
    const grid = this.live('grid_power', t, 1000);
    if (ac === undefined || grid === undefined) return;
    this.store.record(metricKey(this.code, 'house_power'), t, housePower(ac, grid));
  }

  private computeStrings(t: number): void {
    const v1 = this.live('pv1_voltage', t, 1000);
    const i1 = this.live('pv1_current', t, 1000);
    const v2 = this.live('pv2_voltage', t, 1000);
    const i2 = this.live('pv2_current', t, 1000);
    const pv = this.live('pv_power', t, 1000);
    if (v1 === undefined || i1 === undefined || v2 === undefined || i2 === undefined || pv === undefined) return;
    const { p1, p2 } = stringPowers(v1, i1, v2, i2);
    this.store.record(metricKey(this.code, 'pv1_power'), t, round(p1, 1));
    this.store.record(metricKey(this.code, 'pv2_power'), t, round(p2, 1));
    const dev = stringDeviation(p1, p2, pv, this.alerts.strings.min_pv_w);
    if (dev !== null) this.store.record(metricKey(this.code, 'string_deviation'), t, round(dev, 2));
  }

  /** Capacità della batteria: letta una volta alla connessione (spec §3.1). */
  private async readSettings(): Promise<void> {
    const s = SETTINGS_REGISTERS;
    try {
      const regs = await this.client.readHoldingRegisters(s.ratedCapacityWh.address, regLength(s.ratedCapacityWh.type));
      const capacityWh = decode(s.ratedCapacityWh.type, regs);
      this.capacityKwh = this.cfg.battery_capacity_kwh ?? (capacityWh > 0 ? capacityWh / 1000 : undefined);
      this.settingsRead = true;
    } catch (err) {
      // Non bloccante: si riprova alla prossima connessione.
      this.log.warnThrottled('settings', 'lettura capacità batteria fallita', err);
      this.capacityKwh = this.cfg.battery_capacity_kwh;
    }
    this.updateBatteryInfo();
  }

  /**
   * SOC massimo, SOC minimo e modalità di lavoro, ogni minuto. Lo store registra un evento solo
   * al cambio; qui si scrive anche nel log, con il valore precedente.
   */
  private async readBatterySettings(t: number): Promise<void> {
    try {
      for (const block of this.settingsPlan) {
        const regs = await this.client.readHoldingRegisters(block.address, block.quantity);
        for (const { reg, value } of decodeBlock(block, regs)) {
          const key = metricKey(this.code, reg.metric.code);
          const prev = this.store.getLive(key);
          const label = labelFor(reg.metric.code, value);
          if (this.store.record(key, t, value, { label }) && prev && prev.v !== value) {
            this.log.warn(`impostazione cambiata: ${reg.metric.name} ${prev.label ?? prev.v} → ${label}`);
          }
        }
      }
    } catch (err) {
      // Non bloccante: i dati di potenza ed energia continuano ad arrivare.
      this.log.warnThrottled('battery-settings', 'lettura impostazioni batteria fallita', err);
    }
    this.updateBatteryInfo();
  }

  /** Impostazioni della batteria per l'interfaccia (vista Impianto). */
  private updateBatteryInfo(): void {
    const get = (code: string) => this.store.getLive(metricKey(this.code, code))?.v;
    const mode = get('battery_working_mode');
    this.store.setInfo(`${this.code}.battery`, {
      capacityKwh: this.capacityKwh,
      maxSoc: get('battery_max_soc'),
      minSoc: get('battery_min_soc'),
      workingMode: mode,
      workingModeLabel: mode === undefined ? undefined : labelFor('battery_working_mode', mode),
    });
  }
}

function defaultClient(c: HuaweiDeviceConfig): ModbusTcpClient {
  return new ModbusTcpClient({
    host: c.host,
    port: c.port,
    unitId: c.unit_id,
    timeoutMs: c.timeout_ms,
    connectDelayMs: c.connect_delay_ms,
    requestDelayMs: c.request_delay_ms,
  });
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

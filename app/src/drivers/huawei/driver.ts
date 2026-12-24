/**
 * Driver dell'inverter Huawei (spec §3.1): un unico ciclo sequenziale ogni 10 s.
 * - ogni tick: gruppo "fast" (potenze) + consumo della casa;
 * - ogni 6 tick (1 min): gruppo "minute" (stringhe, SOC, stati...) + scostamento stringhe;
 * - ogni 30 tick (5 min): contatori di energia;
 * - ogni 6 tick, per ultime: letture facoltative (temperatura batteria, cloud, Wi-Fi), isolate dalle altre.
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
  DERIVED_METRICS,
  REGISTERS,
  SETTINGS_REGISTERS,
  WIFI_CONNECTED,
  WIFI_METRICS,
  WIFI_REGISTER,
  WORKING_MODE,
  decode,
  decodeBlock,
  labelFor,
  planReads,
  regLength,
  type ReadBlock,
  type RegGroup,
} from './registers.js';

const TICK_MS = 10_000;
/** Attesa dopo una lettura facoltativa fallita: raddoppia a ogni errore, fino al massimo. */
const OPTIONAL_RETRY_MS = 5 * 60_000;
const OPTIONAL_RETRY_MAX_MS = 60 * 60_000;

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
  private optionalFailures = new Map<string, { count: number; retryAt: number }>();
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
      optional: planReads(REGISTERS.filter((r) => r.group === 'optional')),
    };
  }

  registration(): DeviceRegistration {
    return {
      code: this.code,
      driver: 'huawei-modbus',
      name: this.name,
      metrics: [...REGISTERS.map((r) => r.metric), ...WIFI_METRICS, ...DERIVED_METRICS],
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
      }
      if (n % 30 === 0) await this.readGroup('counter', t);
      this.lastSuccess = Date.now();
      this.lastError = null;
      this.backoffMs = 1000;
      if (n % 6 === 0) await this.readOptional(t);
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
    for (const block of this.plans[group]) await this.readBlock(block, t);
  }

  private async readBlock(block: ReadBlock, t: number): Promise<void> {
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

  /** Letture che possono mancare su alcuni firmware o senza Dongle: non lanciano mai errori. */
  private async readOptional(t: number): Promise<void> {
    for (const block of this.plans.optional) {
      await this.tryOptional(`registro ${block.address}`, t, () => this.readBlock(block, t));
    }
    const unit = this.cfg.dongle_unit_id;
    if (unit !== undefined) {
      await this.tryOptional(`Wi-Fi della Dongle (unit ${unit})`, t, () => this.readWifi(unit, t));
    }
  }

  private async tryOptional(name: string, t: number, read: () => Promise<void>): Promise<void> {
    const failed = this.optionalFailures.get(name);
    // Un timeout precedente può aver chiuso la connessione: si riprova al prossimo minuto.
    if (!this.client.connected || (failed && t < failed.retryAt)) return;
    try {
      await read();
      this.optionalFailures.delete(name);
    } catch (err) {
      const count = (failed?.count ?? 0) + 1;
      const wait = Math.min(OPTIONAL_RETRY_MS * 2 ** (count - 1), OPTIONAL_RETRY_MAX_MS);
      this.optionalFailures.set(name, { count, retryAt: t + wait });
      this.log.warnThrottled(`optional:${name}`, `${name}: lettura facoltativa fallita, nuovo tentativo tra ${wait / 60_000} min`, err);
    }
  }

  private async readWifi(unitId: number, t: number): Promise<void> {
    const { address, type } = WIFI_REGISTER;
    const v = decode(type, await this.client.readHoldingRegisters(address, regLength(type), unitId));
    const hasSignal = v >= -100 && v <= 0;
    // Stato sempre come uint16, per i valori negativi fuori scala.
    const status = hasSignal ? WIFI_CONNECTED : v & 0xffff;
    if (hasSignal) this.store.record(metricKey(this.code, 'wifi_signal'), t, v);
    this.store.record(metricKey(this.code, 'wifi_status'), t, status, { label: labelFor('wifi_status', status) });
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

  /** Impostazioni della batteria: lette una volta, mostrate nell'interfaccia (spec §3.1). */
  private async readSettings(): Promise<void> {
    const s = SETTINGS_REGISTERS;
    const read = async (address: number, type: 'U16' | 'U32' | 'I16' | 'I32') =>
      decode(type, await this.client.readHoldingRegisters(address, regLength(type)));
    try {
      const capacityWh = await read(s.ratedCapacityWh.address, s.ratedCapacityWh.type);
      const maxSoc = (await read(s.maxSoc.address, s.maxSoc.type)) / s.maxSoc.gain;
      const minSoc = (await read(s.minSoc.address, s.minSoc.type)) / s.minSoc.gain;
      const mode = await read(s.workingMode.address, s.workingMode.type);
      const capacityKwh = this.cfg.battery_capacity_kwh ?? (capacityWh > 0 ? capacityWh / 1000 : undefined);
      this.store.setInfo(`${this.code}.battery`, {
        capacityKwh,
        maxSoc,
        minSoc,
        workingMode: mode,
        workingModeLabel: WORKING_MODE[mode] ?? `Sconosciuta (${mode})`,
      });
      this.settingsRead = true;
    } catch (err) {
      // Non bloccante: si riprova alla prossima connessione.
      this.log.warnThrottled('settings', 'lettura impostazioni batteria fallita', err);
      if (this.cfg.battery_capacity_kwh) {
        this.store.setInfo(`${this.code}.battery`, { capacityKwh: this.cfg.battery_capacity_kwh });
      }
    }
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

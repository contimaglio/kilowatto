import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ModbusError, ModbusTcpClient } from '../src/drivers/huawei/modbus-tcp.js';
import { REGISTERS, decode, decodeBlock, labelFor, planReads } from '../src/drivers/huawei/registers.js';
import { HuaweiDriver } from '../src/drivers/huawei/driver.js';
import { memoryStore } from './helpers.js';
import type { AlertsConfig, HuaweiDeviceConfig } from '../src/config.js';

describe('decode', () => {
  it('tipi a 16 e 32 bit con segno', () => {
    expect(decode('U16', [0xffff])).toBe(65535);
    expect(decode('I16', [0xffff])).toBe(-1);
    expect(decode('U32', [0x0016, 0xa3de])).toBe(0x16a3de); // 1483742 → 14837.42 kWh
    expect(decode('I32', [0xffff, 0xf9e6])).toBe(-1562); // potenza di rete del test
  });
});

describe('planReads', () => {
  it('unisce solo i registri esattamente contigui dello stesso gruppo', () => {
    const minute = planReads(REGISTERS.filter((r) => r.group === 'minute'));
    const strings = minute.find((b) => b.address === 32016);
    expect(strings?.quantity).toBe(4);
    const alarms = minute.find((b) => b.address === 32008);
    expect(alarms?.quantity).toBe(3);
    const counters = planReads(REGISTERS.filter((r) => r.group === 'counter'));
    expect(counters.find((b) => b.address === 37780)?.quantity).toBe(8);
    expect(counters.find((b) => b.address === 37119)?.quantity).toBe(4);
  });

  it('decodifica un blocco con gain', () => {
    const block = planReads(REGISTERS.filter((r) => r.group === 'minute')).find((b) => b.address === 32016)!;
    const values = decodeBlock(block, [1945, 9, 1919, 8]);
    expect(values.map((v) => v.value)).toEqual([194.5, 0.09, 191.9, 0.08]);
  });
});

describe('labelFor', () => {
  it('stati e allarmi', () => {
    expect(labelFor('inverter_status', 0x0200)).toBe('In rete (0x0200)');
    expect(labelFor('battery_status', 2)).toBe('In funzione (0x0002)');
    expect(labelFor('alarm_1', 0)).toBe('Nessun allarme');
    expect(labelFor('alarm_1', 0b101)).toBe('Bit attivi: 0, 2 (0x0005)');
  });
});

// --- Server Modbus finto per testare client e driver ---

type RegisterBank = Map<number, number>;

function startFakeServer(bank: RegisterBank, opts: { exceptionAt?: number; units?: Map<number, RegisterBank>; requests?: Array<{ unit: number; addr: number }>; silentAt?: number } = {}): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const server = net.createServer((sock) => {
      let rx = Buffer.alloc(0);
      sock.on('data', (chunk) => {
        rx = Buffer.concat([rx, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
        while (rx.length >= 12) {
          const frame = rx.subarray(0, 12);
          rx = rx.subarray(12);
          const tid = frame.readUInt16BE(0);
          const unit = frame.readUInt8(6);
          const addr = frame.readUInt16BE(8);
          const qty = frame.readUInt16BE(10);
          opts.requests?.push({ unit, addr });
          if (addr === opts.silentAt) continue; // nessuna risposta: timeout del client
          if (opts.exceptionAt !== undefined && addr === opts.exceptionAt) {
            const res = Buffer.alloc(9);
            res.writeUInt16BE(tid, 0);
            res.writeUInt16BE(0, 2);
            res.writeUInt16BE(3, 4);
            res.writeUInt8(unit, 6);
            res.writeUInt8(0x83, 7);
            res.writeUInt8(2, 8);
            sock.write(res);
            continue;
          }
          const res = Buffer.alloc(9 + qty * 2);
          res.writeUInt16BE(tid, 0);
          res.writeUInt16BE(0, 2);
          res.writeUInt16BE(3 + qty * 2, 4);
          res.writeUInt8(unit, 6);
          res.writeUInt8(0x03, 7);
          res.writeUInt8(qty * 2, 8);
          for (let i = 0; i < qty; i++) res.writeUInt16BE((opts.units?.get(unit) ?? bank).get(addr + i) ?? 0, 9 + i * 2);
          // risposta spezzata in due pezzi per testare il riassemblaggio
          sock.write(res.subarray(0, 5));
          setTimeout(() => sock.write(res.subarray(5)), 2);
        }
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({ port, close: () => server.close() });
    });
  });
}

function set32(bank: RegisterBank, addr: number, v: number) {
  const u = v < 0 ? v + 0x100000000 : v;
  bank.set(addr, Math.floor(u / 0x10000));
  bank.set(addr + 1, u & 0xffff);
}

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe('ModbusTcpClient', () => {
  it('legge registri e gestisce risposte frammentate', async () => {
    const bank: RegisterBank = new Map([
      [100, 1],
      [101, 2],
      [102, 3],
    ]);
    const srv = await startFakeServer(bank);
    cleanup.push(srv.close);
    const c = new ModbusTcpClient({ host: '127.0.0.1', port: srv.port, unitId: 0, timeoutMs: 1000, connectDelayMs: 0, requestDelayMs: 0 });
    cleanup.push(() => c.close());
    await c.connect();
    const [a, b] = await Promise.all([c.readHoldingRegisters(100, 3), c.readHoldingRegisters(101, 1)]);
    expect(a).toEqual([1, 2, 3]);
    expect(b).toEqual([2]);
  });

  it('propaga le eccezioni Modbus', async () => {
    const srv = await startFakeServer(new Map(), { exceptionAt: 500 });
    cleanup.push(srv.close);
    const c = new ModbusTcpClient({ host: '127.0.0.1', port: srv.port, unitId: 1, timeoutMs: 1000, connectDelayMs: 0, requestDelayMs: 0 });
    cleanup.push(() => c.close());
    await c.connect();
    await expect(c.readHoldingRegisters(500, 1)).rejects.toThrow(ModbusError);
  });
});

describe('HuaweiDriver', () => {
  const alerts = {
    grid_import: { threshold_w: 3500, release_w: 3300, consecutive: 2, repeat_min: 5, release_sec: 60 },
    strings: { min_pv_w: 500, deviation_pct: 10, duration_min: 15 },
    offline: { polling_min: 10, push_intervals: 3, toscana_cycles: 3 },
    voltage: { high_v: 250, low_v: 207, window_min: 10, hysteresis_v: 2 },
    inverter_normal_states: [0x0200],
    disk_free_pct: 15,
  } satisfies AlertsConfig;

  it('legge i gruppi, calcola consumo casa e stringhe', async () => {
    const bank: RegisterBank = new Map();
    set32(bank, 32064, 3000); // pv
    set32(bank, 32080, 2800); // ac
    set32(bank, 37765, 200); // batteria in carica
    set32(bank, 37113, 1000); // immissione
    bank.set(32016, 3500).set(32017, 450).set(32018, 3400).set(32019, 420); // 350V 4.5A / 340V 4.2A
    set32(bank, 32114, 220);
    bank.set(32087, 306);
    set32(bank, 37101, 2300);
    bank.set(37760, 50);
    bank.set(32089, 0x0200);
    set32(bank, 32106, 1483742);
    set32(bank, 37119, 988559);
    set32(bank, 37121, 127276);
    const srv = await startFakeServer(bank);
    cleanup.push(srv.close);
    const cfg: HuaweiDeviceConfig = {
      code: 'inverter',
      driver: 'huawei-modbus',
      name: 'Inverter',
      host: '127.0.0.1',
      port: srv.port,
      unit_id: 0,
      timeout_ms: 1000,
      connect_delay_ms: 0,
      request_delay_ms: 0,
    };
    // lo store va creato con la registrazione del driver
    const tmp = new HuaweiDriver(cfg, memoryStore([]), alerts);
    const store = memoryStore([tmp.registration()]);
    const driver = new HuaweiDriver(cfg, store, alerts);
    cleanup.push(() => void driver.stop());
    const t = Date.parse('2026-07-15T10:00:00Z');
    await driver.runTick(t);
    expect(store.getLive('inverter.house_power')?.v).toBe(1800); // 2800 − 1000
    expect(store.getLive('inverter.total_yield')?.v).toBe(14837.42);
    expect(store.getLive('inverter.grid_export_total')?.v).toBe(9885.59);
    expect(store.getLive('inverter.pv1_power')?.v).toBe(1575);
    expect(store.getLive('inverter.pv2_power')?.v).toBe(1428);
    expect(store.getLive('inverter.string_deviation')?.v).toBeCloseTo(9.33, 1);
    expect(store.getLive('inverter.inverter_status')?.label).toBe('In rete (0x0200)');
    expect(driver.status().lastSuccess).not.toBeNull();
  });

  describe('letture facoltative', () => {
    const t = Date.parse('2026-07-15T10:00:00Z');
    async function setup(opts: NonNullable<Parameters<typeof startFakeServer>[1]>, dongle: number | undefined = 100) {
      const bank: RegisterBank = new Map([[37022, 235], [35127, 3], [37760, 500]]);
      const srv = await startFakeServer(bank, opts);
      cleanup.push(srv.close);
      const cfg: HuaweiDeviceConfig = {
        code: 'inverter', driver: 'huawei-modbus', name: 'Inverter', host: '127.0.0.1', port: srv.port,
        unit_id: 0, timeout_ms: 200, connect_delay_ms: 0, request_delay_ms: 0, dongle_unit_id: dongle,
      };
      const store = memoryStore([new HuaweiDriver(cfg, memoryStore([]), alerts).registration()]);
      const driver = new HuaweiDriver(cfg, store, alerts);
      cleanup.push(() => void driver.stop());
      return { store, driver };
    }
    const dongle = (v: number) => new Map([[100, new Map([[35104, v]])]]);

    it('temperatura della batteria, cloud e segnale Wi-Fi (unit id della Dongle)', async () => {
      const requests: Array<{ unit: number; addr: number }> = [];
      const { store, driver } = await setup({ units: dongle(0x10000 - 61), requests });
      await driver.runTick(t);
      expect(store.getLive('inverter.battery_temp')?.v).toBe(23.5);
      expect(store.getLive('inverter.cloud_status')).toMatchObject({ v: 3, label: 'Valore 3' });
      expect(store.getLive('inverter.wifi_signal')?.v).toBe(-61);
      expect(store.getLive('inverter.wifi_status')?.label).toBe('Collegato');
      expect(requests.filter((r) => r.unit === 100)).toEqual([{ unit: 100, addr: 35104 }]);
    });

    it('Wi-Fi scollegato: stato senza segnale', async () => {
      const { store, driver } = await setup({ units: dongle(0x7fff) });
      await driver.runTick(t);
      expect(store.getLive('inverter.wifi_signal')).toBeUndefined();
      expect(store.getLive('inverter.wifi_status')?.label).toBe('Scollegato');
    });

    it('un registro rifiutato non ferma gli altri e si riprova solo dopo 5 min', async () => {
      const requests: Array<{ unit: number; addr: number }> = [];
      const { store, driver } = await setup({ exceptionAt: 37022, units: dongle(0x10000 - 50), requests });
      for (let i = 0; i <= 30; i++) await driver.runTick(t + i * 10_000);
      expect(store.getLive('inverter.cloud_status')?.v).toBe(3);
      expect(store.getLive('inverter.wifi_signal')?.v).toBe(-50);
      expect(driver.status().lastError).toBeNull();
      expect(requests.filter((r) => r.addr === 37022)).toHaveLength(2); // t0 e t0 + 5 min
    });

    it('Dongle che non risponde: le letture principali continuano al tick successivo', async () => {
      const { store, driver } = await setup({ silentAt: 35104 });
      await driver.runTick(t);
      expect(driver.status().lastError).toBeNull();
      await driver.runTick(t + 10_000);
      expect(store.getLive('inverter.pv_power')?.t).toBe(t + 10_000);
      expect(driver.status().lastError).toBeNull();
    });
  });
});

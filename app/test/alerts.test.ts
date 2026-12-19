import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/alerts/engine.js';
import type { AlertsConfig } from '../src/config.js';
import type { Driver, DriverStatus } from '../src/drivers/types.js';
import { memoryRegistry } from './helpers.js';
import { Store } from '../src/store.js';

const cfg = {
  grid_import: { threshold_w: 3500, release_w: 3300, consecutive: 2, repeat_min: 5, release_sec: 60 },
  strings: { min_pv_w: 500, deviation_pct: 10, duration_min: 15 },
  offline: { polling_min: 10, push_intervals: 3, toscana_cycles: 3 },
  voltage: { high_v: 250, low_v: 207, window_min: 10, hysteresis_v: 2 },
  inverter_normal_states: [0x0200, 0xa000],
  disk_free_pct: 15,
} satisfies AlertsConfig;

function setup(drivers: Driver[] = []) {
  const registry = memoryRegistry([
    {
      code: 'inv',
      driver: 'huawei-modbus',
      name: 'Inverter',
      metrics: [
        { code: 'grid_power', name: 'g', kind: 'gauge', agg: 'avg' },
        { code: 'house_power', name: 'h', kind: 'gauge', agg: 'avg' },
        { code: 'string_deviation', name: 's', kind: 'gauge', agg: 'avg' },
        { code: 'inverter_voltage', name: 'vi', kind: 'gauge', agg: 'avg' },
        { code: 'grid_voltage', name: 'vg', kind: 'gauge', agg: 'avg' },
        { code: 'alarm_1', name: 'a', kind: 'state', agg: 'none' },
        { code: 'inverter_status', name: 'st', kind: 'state', agg: 'none' },
      ],
    },
    { code: 'em', driver: 'shelly-gen1-em', name: 'EM', metrics: [{ code: 'heatpump_power', name: 'Potenza Pompa di calore', kind: 'gauge', agg: 'avg' }] },
  ]);
  const store = new Store(registry, { maxBufferAgeMs: 3600_000, clockCheck: () => true });
  const sent: string[] = [];
  const engine = new AlertEngine(cfg, store, registry, drivers, { send: async (t) => void sent.push(t) }, {
    inverterCode: 'inv',
    submeterPowerKeys: ['em.heatpump_power'],
    tz: 'Europe/Rome',
  });
  engine.start();
  return { store, engine, sent };
}

describe('alert prelievo dalla rete', () => {
  it('scatta dopo 2 letture, ricorda ogni 5 min, rientra dopo 60 s sotto 3300 W', () => {
    const { store, engine, sent } = setup();
    const t0 = Date.now();
    store.record('em.heatpump_power', t0, 2500);
    store.record('inv.house_power', t0, 4200);
    store.record('inv.grid_power', t0, -3600);
    expect(sent).toHaveLength(0);
    store.record('inv.grid_power', t0 + 10_000, -3700);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('3700 W');
    expect(sent[0]).toContain('Pompa di calore 2500 W');
    expect(engine.active().map((a) => a.id)).toContain('grid_import');
    store.record('inv.grid_power', t0 + 120_000, -3800);
    expect(sent).toHaveLength(1);
    store.record('inv.grid_power', t0 + 320_000, -3800);
    expect(sent).toHaveLength(2); // promemoria
    store.record('inv.grid_power', t0 + 330_000, -3400); // tra 3300 e 3500: non rientra
    store.record('inv.grid_power', t0 + 400_000, -3000);
    store.record('inv.grid_power', t0 + 450_000, -2900);
    expect(sent).toHaveLength(2);
    store.record('inv.grid_power', t0 + 460_000, -2800);
    expect(sent).toHaveLength(3);
    expect(sent[2]).toContain('rientrato');
    expect(engine.active()).toHaveLength(0);
  });

  it('una singola lettura sopra soglia non basta', () => {
    const { store, sent } = setup();
    const t0 = Date.now();
    store.record('inv.grid_power', t0, -4000);
    store.record('inv.grid_power', t0 + 10_000, -1000);
    store.record('inv.grid_power', t0 + 20_000, -4000);
    expect(sent).toHaveLength(0);
  });
});

describe('alert inverter', () => {
  it('allarmi e stati anomali solo ai cambi', () => {
    const { store, sent } = setup();
    store.record('inv.alarm_1', 1000, 4, { label: 'Bit attivi: 2' });
    store.record('inv.alarm_1', 2000, 4, { label: 'Bit attivi: 2' });
    store.record('inv.alarm_1', 3000, 0, { label: 'Nessun allarme' });
    expect(sent).toEqual(['🚨 Allarme inverter (registro 1): Bit attivi: 2', '✅ Allarme inverter rientrato (registro 1).']);
    store.record('inv.inverter_status', 4000, 0x0200, { label: 'In rete' });
    store.record('inv.inverter_status', 5000, 0x0300, { label: 'Spento: guasto' });
    store.record('inv.inverter_status', 6000, 0xa000, { label: 'Standby: nessun irraggiamento' });
    expect(sent.slice(2)).toEqual(['🚨 Stato inverter anomalo: Spento: guasto', '✅ Inverter di nuovo in uno stato normale: Standby: nessun irraggiamento']);
  });
});

describe('alert stringhe', () => {
  it('scostamento > 10 % per 15 min, una volta al giorno', () => {
    const { store, sent, engine } = setup();
    const t0 = Date.parse('2026-07-15T08:00:00Z');
    for (let i = 0; i <= 15; i++) store.record('inv.string_deviation', t0 + i * 60_000, 12);
    expect(sent).toHaveLength(1);
    expect(engine.active().map((a) => a.id)).toContain('strings');
    for (let i = 16; i <= 40; i++) store.record('inv.string_deviation', t0 + i * 60_000, 12);
    expect(sent).toHaveLength(1);
    store.record('inv.string_deviation', t0 + 41 * 60_000, 3);
    expect(engine.active().map((a) => a.id)).not.toContain('strings');
  });

  it('un buco nei campioni azzera il conteggio', () => {
    const { store, sent } = setup();
    const t0 = Date.parse('2026-07-15T08:00:00Z');
    for (let i = 0; i < 10; i++) store.record('inv.string_deviation', t0 + i * 60_000, 20);
    for (let i = 20; i < 30; i++) store.record('inv.string_deviation', t0 + i * 60_000, 20);
    expect(sent).toHaveLength(0);
  });
});

describe('alert offline', () => {
  it('notifica la caduta e il ritorno', () => {
    let status: DriverStatus = { lastSuccess: Date.now(), lastError: null, offlineAfterMs: 600_000 };
    const driver = { code: 'em', name: 'Shelly EM', status: () => status } as unknown as Driver;
    const { engine, sent } = setup([driver]);
    engine.checkOffline();
    expect(sent).toHaveLength(0);
    status = { lastSuccess: Date.now() - 700_000, lastError: 'timeout', offlineAfterMs: 600_000 };
    engine.checkOffline();
    expect(sent[0]).toContain('Shelly EM offline');
    engine.checkOffline();
    expect(sent).toHaveLength(1);
    status = { lastSuccess: Date.now(), lastError: null, offlineAfterMs: 600_000 };
    engine.checkOffline();
    expect(sent[1]).toContain('di nuovo online');
  });
});

describe('alert tensione', () => {
  const min = 60_000;

  it("alta: scatta sulla media di 10 min all'inverter, rientra sotto soglia − isteresi", () => {
    const { store, engine, sent } = setup();
    const t0 = Date.now();
    // 9 minuti a 252 V: la finestra non è ancora piena.
    for (let i = 0; i < 9; i++) store.record('inv.inverter_voltage', t0 + i * min, 252);
    expect(sent).toHaveLength(0);
    store.record('inv.inverter_voltage', t0 + 9 * min, 252);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('252.0 V');
    expect(engine.active().map((a) => a.id)).toContain('voltage_high');
    // La tensione al contatore non conta per l'alta.
    store.record('inv.grid_voltage', t0 + 9 * min, 260);
    expect(sent).toHaveLength(1);
    // Scende a 247 V: la media passa sotto 248 V solo dopo alcuni minuti.
    let i = 10;
    while (sent.length === 1 && i < 30) store.record('inv.inverter_voltage', t0 + i++ * min, 247);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('rientrata');
    expect(engine.active().map((a) => a.id)).not.toContain('voltage_high');
  });

  it('un picco breve non basta', () => {
    const { store, sent } = setup();
    const t0 = Date.now();
    for (let i = 0; i < 20; i++) store.record('inv.inverter_voltage', t0 + i * min, i === 12 ? 262 : 240);
    expect(sent).toHaveLength(0);
  });

  it('bassa: usa la tensione al contatore e ignora gli 0 V dello standby', () => {
    const { store, engine, sent } = setup();
    const t0 = Date.now();
    for (let i = 0; i < 10; i++) {
      store.record('inv.inverter_voltage', t0 + i * min, 0);
      store.record('inv.grid_voltage', t0 + i * min, 204);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('bassa');
    expect(sent[0]).toContain('204.0 V');
    expect(engine.active().map((a) => a.id)).toEqual(['voltage_low']);
  });

  it('un buco nei campioni azzera la media', () => {
    const { store, sent } = setup();
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) store.record('inv.inverter_voltage', t0 + i * min, 255);
    for (let i = 12; i < 17; i++) store.record('inv.inverter_voltage', t0 + i * min, 255);
    expect(sent).toHaveLength(0);
  });
});

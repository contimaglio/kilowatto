import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseFileConfig, substituteEnv } from '../src/config.js';
import { memoryStore } from './helpers.js';

describe('substituteEnv', () => {
  it('sostituisce variabili e default', () => {
    expect(substituteEnv('host: ${H}\nport: ${P:-6607}', { H: '10.0.0.5' })).toBe('host: 10.0.0.5\nport: 6607');
    expect(() => substituteEnv('${MISSING}', {})).toThrow(/MISSING/);
  });
});

describe('parseFileConfig', () => {
  const yaml = `
devices:
  - code: inverter
    driver: huawei-modbus
    name: Inverter
    host: \${INVERTER_HOST}
    port: \${INVERTER_PORT:-6607}
  - code: ht
    driver: shelly-gen1-ht
    name: Camera
    shelly_id: shellyht-D46C67
`;

  it('applica i default e le conversioni', () => {
    const cfg = parseFileConfig(yaml, { INVERTER_HOST: '192.168.77.10' });
    const inv = cfg.devices[0]!;
    expect(inv.driver).toBe('huawei-modbus');
    if (inv.driver === 'huawei-modbus') {
      expect(inv.port).toBe(6607);
      expect(inv.unit_id).toBe(0);
    }
    expect(cfg.alerts.grid_import.threshold_w).toBe(3500);
    expect(cfg.alerts.strings.deviation_pct).toBe(10);
    expect(cfg.kpi.yield_includes_battery).toBe(false);
    expect(cfg.timezone).toBe('Europe/Rome');
  });

  it('ignora ${...} nei commenti e valida config/devices.yaml del repository', () => {
    expect(() => parseFileConfig(`# usa \${NOME}\n${yaml}`, { INVERTER_HOST: 'x' })).not.toThrow();
    const text = readFileSync(new URL('../../config/devices.yaml', import.meta.url), 'utf8');
    const cfg = parseFileConfig(text, { INVERTER_HOST: '192.168.77.10', SHELLY_EM_HOST: '192.168.77.11', REFOSS_HOST: '192.168.77.12', SHELLY_LIGHT_HOST: '192.168.77.13' });
    expect(cfg.devices.map((d) => d.driver)).toEqual(['huawei-modbus', 'refoss-em06p', 'shelly-gen1-em', 'shelly-gen1-ht', 'shelly-gen1-relay', 'vimar-thermostat', 'vimar-thermostat', 'toscana-cfr', 'internet-dns', 'lg-webos']);
  });

  it('rifiuta codici duplicati e driver sconosciuti', () => {
    expect(() => parseFileConfig(yaml.replace('code: ht', 'code: inverter'), { INVERTER_HOST: 'x' })).toThrow(/duplicato/);
    expect(() => parseFileConfig('devices:\n  - code: a\n    driver: boh\n    name: a\n')).toThrow(/non valido/);
  });
});

describe('Store', () => {
  const devices = [
    {
      code: 'inv',
      driver: 'x',
      name: 'x',
      metrics: [
        { code: 'p', name: 'p', kind: 'gauge' as const, agg: 'avg' as const, min: 0, max: 100 },
        { code: 's', name: 's', kind: 'state' as const, agg: 'none' as const },
      ],
    },
  ];

  it('scarta valori fuori range e salva gli stati solo ai cambi', () => {
    const store = memoryStore(devices);
    expect(store.record('inv.p', 1000, 50)).toBe(true);
    expect(store.record('inv.p', 2000, 500)).toBe(false);
    store.record('inv.s', 1000, 1, { label: 'A' });
    store.record('inv.s', 2000, 1, { label: 'A' });
    store.record('inv.s', 3000, 2, { label: 'B' });
    expect(store.pendingCount()).toBe(3); // 1 misura + 2 eventi
    expect(store.getLive('inv.s')).toEqual({ t: 3000, v: 2, label: 'B' });
    expect(store.pending(1, 0, 5000)).toEqual([{ t: 1000, v: 50 }]);
  });

  it('flush: in caso di errore i dati restano nel buffer', async () => {
    const store = memoryStore(devices);
    const now = Date.now();
    store.record('inv.p', now, 10);
    const failing = { query: vi.fn().mockRejectedValue(new Error('down')) };
    await store.flush(failing as never);
    expect(store.pendingCount()).toBe(1);
    expect(store.lastFlushError).toBe('down');
    const ok = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await store.flush(ok as never);
    expect(store.pendingCount()).toBe(0);
    expect(ok.query).toHaveBeenCalledTimes(1);
    const [sql, params] = ok.query.mock.calls[0]!;
    expect(sql).toContain('ON CONFLICT (metric_id, time) DO NOTHING');
    expect(params[2]).toEqual([10]);
  });

  it('non salva nulla se l\'orologio non è sincronizzato', async () => {
    const { Store } = await import('../src/store.js');
    const { memoryRegistry } = await import('./helpers.js');
    const store = new Store(memoryRegistry(devices), { maxBufferAgeMs: 1000, clockCheck: () => false });
    expect(store.record('inv.p', 1000, 50)).toBe(false);
  });
});

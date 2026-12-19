import { describe, expect, it, vi } from 'vitest';
import type { AlertsConfig, RefossEm06pDeviceConfig, ShellyEmDeviceConfig, ShellyHtDeviceConfig, ToscanaDeviceConfig } from '../src/config.js';
import { ShellyEmDriver } from '../src/drivers/shelly/em.js';
import { ShellyHtDriver } from '../src/drivers/shelly/ht.js';
import { RefossEm06pDriver, refossKey } from '../src/drivers/refoss/em06p.js';
import type { Fetcher } from '../src/drivers/shelly/em.js';
import { ToscanaDriver, parseToscana } from '../src/drivers/toscana/driver.js';
import { memoryStore } from './helpers.js';

const alerts = {
  grid_import: { threshold_w: 3500, release_w: 3300, consecutive: 2, repeat_min: 5, release_sec: 60 },
  strings: { min_pv_w: 500, deviation_pct: 10, duration_min: 15 },
  offline: { polling_min: 10, push_intervals: 3, toscana_cycles: 3 },
  voltage: { high_v: 250, low_v: 207, window_min: 10, hysteresis_v: 2 },
  inverter_normal_states: [0x0200],
  disk_free_pct: 15,
} satisfies AlertsConfig;

// Risposta reale dell'endpoint (18/12/2026 18:00), abbreviata.
const TOSCANA_SAMPLE = {
  anemo: { date: '18/12/2026 18:00:00', speed: '2.8', speed_label: 'm-s', dir: '182', id: 'TOS11000045' },
  radio: { date: '18/12/2026 18:00:00', value: '1', id: 'TOS11000045' },
  pluvio: { date: '18/12/2026 18:00:00', CUM00: '0.4', CUM01: '4.6', CUM03: '4.6', TR01: '-', id: 'TOS11000045' },
  termo: { date: '18/12/2026 18:00:00', value: '11.2', id: 'TOS11000045' },
  igro: { date: '18/12/2026 18:00:00', value: '87', id: 'TOS11000045' },
};

describe('parseToscana', () => {
  it('estrae tutte le metriche con il timestamp convertito in UTC', () => {
    const { readings, cum01 } = parseToscana(TOSCANA_SAMPLE);
    const byCode = Object.fromEntries(readings.map((r) => [r.metricCode, r]));
    expect(byCode.outdoor_temp?.value).toBe(11.2);
    expect(byCode.outdoor_humidity?.value).toBe(87);
    expect(byCode.solar_radiation?.value).toBe(1);
    expect(byCode.wind_speed?.value).toBe(2.8);
    expect(byCode.wind_dir?.value).toBe(182);
    expect(byCode.rain?.value).toBe(0.4);
    expect(new Date(byCode.outdoor_temp!.t).toISOString()).toBe('2026-12-18T17:00:00.000Z');
    expect(cum01?.value).toBe(4.6);
  });

  it('ignora i valori mancanti ("-")', () => {
    const { readings } = parseToscana({ termo: { date: '18/12/2026 18:00:00', value: '-' } });
    expect(readings).toHaveLength(0);
  });

  it('fallisce in modo esplicito se il formato cambia', () => {
    expect(() => parseToscana({ foo: {} })).toThrow(/formato inatteso/);
    expect(() => parseToscana({ termo: { date: '2026-12-18', value: '1' } })).toThrow(/formato data/);
  });
});

describe('ToscanaDriver', () => {
  const cfg: ToscanaDeviceConfig = {
    code: 'toscana',
    driver: 'toscana-cfr',
    name: 'Stazione',
    station_id: 'TOS11000045',
    url: 'https://example/{station}',
    schedule: '10,25,40,55 * * * *',
    retry_delay_sec: 120,
    max_retries: 2,
    timeout_ms: 1000,
  };

  it('salva in upsert e riprova se il dato non è ancora aggiornato', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn().mockResolvedValue(TOSCANA_SAMPLE);
      const tmp = new ToscanaDriver(cfg, memoryStore([]), alerts, 'Europe/Rome', fetcher);
      const store = memoryStore([tmp.registration()]);
      const d = new ToscanaDriver(cfg, store, alerts, 'Europe/Rome', fetcher);
      await d.cycle(0);
      expect(store.getLive('toscana.outdoor_temp')?.v).toBe(11.2);
      expect(store.pendingCount()).toBe(6);
      expect(fetcher).toHaveBeenCalledWith('https://example/TOS11000045', 1000);
      // secondo ciclo: stessi timestamp → nessun nuovo dato, retry programmato
      await d.cycle(0);
      expect(store.pendingCount()).toBe(6);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetcher).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetcher).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(fetcher).toHaveBeenCalledTimes(4); // max 2 retry
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ShellyEmDriver', () => {
  const cfg: ShellyEmDeviceConfig = {
    code: 'shelly-em',
    driver: 'shelly-gen1-em',
    name: 'Shelly EM',
    host: '192.168.77.50',
    interval_sec: 60,
    timeout_ms: 1000,
    noise_floor_w: 10,
    channels: [
      { index: 0, code: 'washer', name: 'Lavatrice', voltage: true },
      { index: 1, code: 'heatpump', name: 'Pompa di calore', voltage: false },
    ],
  };

  it('registra potenza, energia in kWh e tensione', async () => {
    const tmp = new ShellyEmDriver(cfg, memoryStore([]), alerts);
    const store = memoryStore([tmp.registration()]);
    const fetcher = vi.fn().mockResolvedValue({
      emeters: [
        { power: 512.3, voltage: 231.2, total: 123456.7, is_valid: true },
        { power: 1800, voltage: 231.2, total: 987654, is_valid: true },
      ],
    });
    const d = new ShellyEmDriver(cfg, store, alerts, fetcher);
    await d.poll(Date.now());
    expect(fetcher).toHaveBeenCalledWith('http://192.168.77.50/status', 1000);
    expect(store.getLive('shelly-em.washer_power')?.v).toBe(512.3);
    expect(store.getLive('shelly-em.washer_energy')?.v).toBe(123.457);
    expect(store.getLive('shelly-em.heatpump_energy')?.v).toBe(987.654);
    expect(store.getLive('shelly-em.voltage')?.v).toBe(231.2);
    expect(d.status().lastSuccess).not.toBeNull();
    expect(d.powerMetricKeys()).toEqual(['shelly-em.washer_power', 'shelly-em.heatpump_power']);
  });

  it('azzera i negativi piccoli della potenza', async () => {
    const tmp = new ShellyEmDriver(cfg, memoryStore([]), alerts);
    const store = memoryStore([tmp.registration()]);
    const d = new ShellyEmDriver(cfg, store, alerts, vi.fn().mockResolvedValue({
      emeters: [{ power: -5, total: 1, is_valid: true }, { power: -40, total: 1, is_valid: true }],
    }));
    await d.poll(Date.now());
    expect(store.getLive('shelly-em.washer_power')?.v).toBe(0);
    expect(store.getLive('shelly-em.heatpump_power')?.v).toBe(-40);
  });

  it('scarta i canali con is_valid = false e registra l\'errore di rete', async () => {
    const tmp = new ShellyEmDriver(cfg, memoryStore([]), alerts);
    const store = memoryStore([tmp.registration()]);
    const d = new ShellyEmDriver(cfg, store, alerts, vi.fn().mockResolvedValue({ emeters: [{ power: 1, is_valid: false }, { power: 2, total: 1, is_valid: true }] }));
    await d.poll(Date.now());
    expect(store.getLive('shelly-em.washer_power')).toBeUndefined();
    expect(store.getLive('shelly-em.heatpump_power')?.v).toBe(2);
    const d2 = new ShellyEmDriver(cfg, store, alerts, vi.fn().mockRejectedValue(new Error('timeout')));
    await d2.poll(Date.now());
    expect(d2.status().lastError).toBe('timeout');
  });
});

describe('ShellyHtDriver', () => {
  const cfg: ShellyHtDeviceConfig = { code: 'ht-camera', driver: 'shelly-gen1-ht', name: 'Camera', shelly_id: 'shellyht-D46C67', expected_interval_min: 10 };

  it('accetta un report valido e rifiuta quelli non numerici', () => {
    const tmp = new ShellyHtDriver(cfg, memoryStore([]), alerts);
    const store = memoryStore([tmp.registration()]);
    const d = new ShellyHtDriver(cfg, store, alerts);
    expect(d.ingest({ id: 'shellyht-D46C67', temp: '16.25', hum: '77.5' })).toBe('ok');
    expect(store.getLive('ht-camera.temperature')?.v).toBe(16.25);
    expect(store.getLive('ht-camera.humidity')?.v).toBe(77.5);
    expect(d.ingest({ id: 'shellyht-D46C67', temp: 'abc' })).toBe('invalid');
    expect(d.ingest({ id: 'shellyht-D46C67', hum: '150' })).toBe('invalid');
    expect(d.status().offlineAfterMs).toBe(30 * 60_000);
  });
});

// Risposta reale di GET /rpc/Refoss.Status.Get (EM06P, firmware 2.1.13, 19/12/2026), abbreviata.
const REFOSS_SAMPLE = {
  'em:1': { id: 1, current: 0.906, voltage: 235.155, power: 132.393, pf: 0.62, year_energy: 0.002, month_energy: 0.002, day_energy: 0.002 },
  'em:2': { id: 2, current: 0.133, voltage: 235.134, power: 17.03, pf: 0.54, year_energy: 0, month_energy: 0, day_energy: 0 },
  'em:3': { id: 3, current: 0.29, voltage: 235.22, power: 43.184, pf: 0.63, year_energy: 0, month_energy: 0, day_energy: 0 },
  'em:4': { id: 4, current: 0.056, voltage: 234.904, power: 0.68, pf: 0.05, year_energy: 0, month_energy: 0, day_energy: 0 },
  'em:5': { id: 5, current: 0.685, voltage: 234.883, power: -2.549, pf: -0.02, year_energy: 0, month_energy: 0, day_energy: 0 },
  'em:6': { id: 6, current: 0.841, voltage: 234.969, power: 119.348, pf: 0.6, year_energy: 0.001, month_energy: 0.001, day_energy: 0.001 },
  wifi: { sta_ip: '192.168.77.94', status: 'connected', rssi: -29 },
  sys: { mac: 'c4:e7:ae:34:d1:0e', uptime: 79 },
};

describe('RefossEm06pDriver', () => {
  const cfg: RefossEm06pDeviceConfig = {
    code: 'refoss',
    driver: 'refoss-em06p',
    name: 'Refoss EM06P',
    host: '192.168.77.94',
    interval_sec: 60,
    timeout_ms: 1000,
    noise_floor_w: 10,
    channels: [
      { channel: 'C1', code: 'heatpump', name: 'Pompa di calore', invert: false },
      { channel: 'B2', code: 'induction', name: 'Piano induzione', invert: true },
      { channel: 'C2', code: 'fridge', name: 'Frigo', invert: false },
    ],
  };
  const make = (fetcher: Fetcher) => {
    const tmp = new RefossEm06pDriver(cfg, memoryStore([]), alerts);
    const store = memoryStore([tmp.registration()]);
    return { store, d: new RefossEm06pDriver(cfg, store, alerts, fetcher) };
  };

  it('mappa le etichette A1…C2 sugli id em:1…em:6', () => {
    expect(['A1', 'B1', 'C1', 'A2', 'B2', 'C2'].map((c) => refossKey(c as 'A1'))).toEqual(['em:1', 'em:2', 'em:3', 'em:4', 'em:5', 'em:6']);
  });

  it('registra potenza (con inversione) ed energia annuale come contatore', async () => {
    const fetcher = vi.fn().mockResolvedValue(REFOSS_SAMPLE);
    const { store, d } = make(fetcher);
    await d.poll(Date.now());
    expect(fetcher).toHaveBeenCalledWith('http://192.168.77.94/rpc/Refoss.Status.Get', 1000);
    expect(store.getLive('refoss.heatpump_power')?.v).toBe(43.184);
    expect(store.getLive('refoss.induction_power')?.v).toBe(2.549);
    expect(store.getLive('refoss.fridge_energy')?.v).toBe(0.001);
    expect(d.powerMetricKeys()).toEqual(['refoss.heatpump_power', 'refoss.induction_power', 'refoss.fridge_power']);
    expect(d.status().lastSuccess).not.toBeNull();
  });

  it('accetta l\'azzeramento di capodanno del contatore annuale', async () => {
    const t0 = Date.parse('2026-12-31T22:59:00Z');
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ 'em:3': { power: 900, year_energy: 2841.512 } })
      .mockResolvedValueOnce({ 'em:3': { power: 900, year_energy: 0.004 } });
    const { store, d } = make(fetcher);
    await d.poll(t0);
    await d.poll(t0 + 60_000);
    expect(store.getLive('refoss.heatpump_energy')?.v).toBe(0.004);
  });

  it('azzera i negativi piccoli (rumore), lascia quelli grandi (pinza al contrario)', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      'em:3': { power: -4.8, year_energy: 1 },
      'em:5': { power: 2.5, year_energy: 1 }, // invertito: −2,5 W
      'em:6': { power: -320, year_energy: 1 },
    });
    const { store, d } = make(fetcher);
    await d.poll(Date.now());
    expect(store.getLive('refoss.heatpump_power')?.v).toBe(0);
    expect(store.getLive('refoss.induction_power')?.v).toBe(0);
    expect(store.getLive('refoss.fridge_power')?.v).toBe(-320);
  });

  it('segnala una risposta senza canali e gli errori di rete', async () => {
    const { d } = make(vi.fn().mockResolvedValue({ sys: {} }));
    await d.poll(Date.now());
    expect(d.status().lastError).toBe('nessun canale nella risposta');
    const { d: d2 } = make(vi.fn().mockRejectedValue(new Error('HTTP 401')));
    await d2.poll(Date.now());
    expect(d2.status().lastError).toBe('HTTP 401');
  });
});

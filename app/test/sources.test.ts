import { describe, expect, it, vi } from 'vitest';
import type { AlertsConfig, ShellyEmDeviceConfig, ShellyHtDeviceConfig, ToscanaDeviceConfig } from '../src/config.js';
import { ShellyEmDriver } from '../src/drivers/shelly/em.js';
import { ShellyHtDriver } from '../src/drivers/shelly/ht.js';
import { ToscanaDriver, parseToscana } from '../src/drivers/toscana/driver.js';
import { memoryStore } from './helpers.js';

const alerts = {
  grid_import: { threshold_w: 3500, release_w: 3300, consecutive: 2, repeat_min: 5, release_sec: 60 },
  strings: { min_pv_w: 500, deviation_pct: 10, duration_min: 15 },
  offline: { polling_min: 10, push_intervals: 3, toscana_cycles: 3 },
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

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer, isPrivateIp, type ApiDeps } from '../src/api/server.js';
import { ShellyHtDriver } from '../src/drivers/shelly/ht.js';
import { ShellyRelayDriver } from '../src/drivers/shelly/relay.js';
import { CommandRefused } from '../src/drivers/vimar/thermostat.js';
import { parseFileConfig, type AppConfig } from '../src/config.js';
import { QueryService } from '../src/queries.js';
import { memoryRegistry } from './helpers.js';
import { Store } from '../src/store.js';

describe('isPrivateIp', () => {
  it('LAN, loopback, Tailscale e Docker sono ammessi', () => {
    for (const ip of ['192.168.77.107', '10.0.0.1', '172.18.0.1', '127.0.0.1', '::1', '::ffff:192.168.1.5', '100.101.102.103']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1']) expect(isPrivateIp(ip), ip).toBe(false);
  });
});

let app: FastifyInstance | null = null;
let close: (() => void) | null = null;
afterEach(async () => {
  close?.();
  await app?.close();
  app = null;
});

async function setup(telegram?: ApiDeps['telegram'], relayFetcher: () => Promise<unknown> = async () => ({ ison: true }), thermostats: unknown[] = []) {
  const file = parseFileConfig(`
devices:
  - code: ht-camera
    driver: shelly-gen1-ht
    name: Camera
    shelly_id: shellyht-D46C67
  - code: light
    driver: shelly-gen1-relay
    name: Luce
    host: shelly
`);
  const cfg: AppConfig = {
    ...file,
    env: {
      HTTP_HOST: '127.0.0.1',
      HTTP_PORT: 0,
      DEVICES_FILE: '',
      CONFIG_DIR: '',
      PUBLIC_DIR: '/non/esiste',
      FLUSH_INTERVAL_SEC: 300,
      BUFFER_MAX_AGE_MIN: 60,
      BACKUP_ENABLED: false,
      BACKUP_DIR: '',
      ENV_FILE: '',
      BACKUP_CRON: '30 3 * * *',
      BACKUP_KEEP_DAILY: 7,
      BACKUP_KEEP_WEEKLY: 4,
      DISK_PATH: '/',
    },
  };
  const htCfg = file.devices[0]!;
  if (htCfg.driver !== 'shelly-gen1-ht') throw new Error('config di test');
  const probe = new ShellyHtDriver(htCfg, null as never, file.alerts);
  const relayCfg = file.devices[1]!;
  if (relayCfg.driver !== 'shelly-gen1-relay') throw new Error('config di test');
  const relayProbe = new ShellyRelayDriver(relayCfg, null as never, file.alerts);
  const registry = memoryRegistry([probe.registration(), relayProbe.registration()]);
  const store = new Store(registry, { maxBufferAgeMs: 3600_000, clockCheck: () => true });
  const ht = new ShellyHtDriver(htCfg, store, file.alerts);
  const pool = { query: async () => ({ rows: [] }) } as never;
  const deps: ApiDeps = {
    cfg,
    pool,
    registry,
    store,
    queries: new QueryService(pool, registry, store, 'Europe/Rome', null, false),
    drivers: [ht],
    htDrivers: [ht],
    relays: [new ShellyRelayDriver(relayCfg, store, file.alerts, relayFetcher)],
    thermostats: thermostats as ApiDeps['thermostats'],
    inverterCode: null,
    backupStatus: () => null,
    activeAlerts: () => [],
    telegram,
  };
  const srv = await createServer(deps);
  app = srv.app;
  close = srv.closeStreams;
  return { app: srv.app, store };
}

describe('API', () => {
  it('ingest H&T: 200 valido, 400 invalido, 404 sconosciuto, 403 da IP pubblico', async () => {
    const { app, store } = await setup();
    const ok = await app.inject({ url: '/ingest/ht?hum=77.5&temp=16.25&id=shellyht-D46C67', remoteAddress: '192.168.77.107' });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('');
    expect(store.getLive('ht-camera.temperature')?.v).toBe(16.25);
    expect((await app.inject({ url: '/ingest/ht?hum=x&id=shellyht-D46C67', remoteAddress: '192.168.77.107' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/ingest/ht?hum=50&id=altro', remoteAddress: '192.168.77.107' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/ingest/ht?hum=50&id=shellyht-D46C67', remoteAddress: '8.8.8.8' })).statusCode).toBe(403);
  });

  it('live, meta, health e validazione dei parametri', async () => {
    const { app } = await setup();
    const live = await app.inject({ url: '/api/live' });
    expect(live.statusCode).toBe(200);
    expect(live.json().devices[0]).toMatchObject({ code: 'ht-camera', online: false });
    const meta = await app.inject({ url: '/api/meta' });
    expect(meta.json().metrics.map((m: { key: string }) => m.key)).toEqual(['ht-camera.temperature', 'ht-camera.humidity', 'light.output', 'light.power']);
    expect((await app.inject({ url: '/api/health' })).json().ok).toBe(true);
    expect((await app.inject({ url: '/api/series' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/kpi?period=week' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/kpi?period=day&date=ieri' })).statusCode).toBe(400);
    const series = await app.inject({ url: '/api/series?metrics=ht-camera.temperature&from=2026-12-18T00:00:00Z&to=2026-12-18T01:00:00Z' });
    expect(series.json()).toMatchObject({ step: 'raw', series: [{ key: 'ht-camera.temperature', points: [] }] });
  });

  it('comando del relè: solo JSON valido da IP privato, errori del dispositivo riportati', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ison: true }).mockRejectedValueOnce(new Error('timeout'));
    const { app, store } = await setup(undefined, fetcher);
    const post = (payload: unknown, url = '/api/relay/light', remoteAddress = '192.168.77.20') =>
      app.inject({ method: 'POST', url, payload: payload as object, remoteAddress });
    expect((await post({ on: true }, undefined, '8.8.8.8')).statusCode).toBe(403);
    expect((await post({ on: true }, '/api/relay/altro')).statusCode).toBe(404);
    expect((await post({ on: 'true' })).statusCode).toBe(400);
    // Quello che può inviare un sito esterno senza preflight: testo semplice o nessun corpo.
    const text = await app.inject({ method: 'POST', url: '/api/relay/light', payload: '{"on":true}', headers: { 'content-type': 'text/plain' }, remoteAddress: '192.168.77.20' });
    expect(text.statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/relay/light', remoteAddress: '192.168.77.20' })).statusCode).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    const ok = await post({ on: true });
    expect(ok.json()).toMatchObject({ on: true });
    expect(store.getLive('light.output')?.v).toBe(1);
    const fail = await post({ on: false });
    expect(fail.statusCode).toBe(502);
    expect(fail.json().error).toBe('timeout');
  });

  it('comando del termostato: un solo ordine per volta, rifiuti ed errori distinti', async () => {
    const setTimed = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new CommandRefused('spento')).mockRejectedValueOnce(new Error('cloud'));
    const resumeProgram = vi.fn().mockResolvedValue(undefined);
    const { app } = await setup(undefined, undefined, [{ code: 'ground', name: 'Piano terra', setTimed, resumeProgram }]);
    const post = async (payload: object, code = 'ground', remoteAddress = '192.168.77.20') =>
      (await app.inject({ method: 'POST', url: `/api/thermostat/${code}`, payload, remoteAddress })).statusCode;
    expect(await post({ setpoint: 20 }, 'ground', '8.8.8.8')).toBe(403);
    expect(await post({ setpoint: 20 }, 'altro')).toBe(404);
    for (const bad of [{}, { setpoint: '20' }, { resume: false }, { setpoint: 20, resume: true }]) expect(await post(bad)).toBe(400);
    expect(setTimed).not.toHaveBeenCalled();
    expect(await post({ setpoint: 20.5 })).toBe(200);
    expect(setTimed).toHaveBeenCalledWith(20.5);
    expect(await post({ setpoint: 20.5 })).toBe(409);
    expect(await post({ setpoint: 20.5 })).toBe(502);
    expect(await post({ resume: true })).toBe(200);
    expect(resumeProgram).toHaveBeenCalledTimes(1);
  });

  it('notifica Telegram di prova: solo da IP privato, al massimo una al minuto, esito esplicito', async () => {
    const results = [{ ok: false as const, error: 'HTTP 400: chat not found' }, { ok: true as const }];
    const { app } = await setup({ configured: true, test: async () => results.shift()! });
    const url = '/api/telegram/test';
    expect((await app.inject({ method: 'POST', url, remoteAddress: '8.8.8.8' })).statusCode).toBe(403);
    const fail = await app.inject({ method: 'POST', url, remoteAddress: '192.168.77.20' });
    expect(fail.statusCode).toBe(502);
    expect(fail.json().error).toMatch(/chat not found/);
    expect((await app.inject({ method: 'POST', url, remoteAddress: '192.168.77.20' })).statusCode).toBe(429);
    expect((await app.inject({ url: '/api/meta' })).json().telegramConfigured).toBe(true);
  });
});

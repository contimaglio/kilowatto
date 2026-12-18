import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer, isPrivateIp, type ApiDeps } from '../src/api/server.js';
import { ShellyHtDriver } from '../src/drivers/shelly/ht.js';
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

async function setup(telegram?: ApiDeps['telegram']) {
  const file = parseFileConfig(`
devices:
  - code: ht-camera
    driver: shelly-gen1-ht
    name: Camera
    shelly_id: shellyht-D46C67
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
      BACKUP_REMOTE: 'x',
      BACKUP_CRON: '30 3 * * *',
      BACKUP_KEEP_DAILY: 7,
      BACKUP_KEEP_WEEKLY: 4,
      DISK_PATH: '/',
    },
  };
  const htCfg = file.devices[0]!;
  if (htCfg.driver !== 'shelly-gen1-ht') throw new Error('config di test');
  const probe = new ShellyHtDriver(htCfg, null as never, file.alerts);
  const registry = memoryRegistry([probe.registration()]);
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
    expect(meta.json().metrics.map((m: { key: string }) => m.key)).toEqual(['ht-camera.temperature', 'ht-camera.humidity']);
    expect((await app.inject({ url: '/api/health' })).json().ok).toBe(true);
    expect((await app.inject({ url: '/api/series' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/kpi?period=week' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/kpi?period=day&date=ieri' })).statusCode).toBe(400);
    const series = await app.inject({ url: '/api/series?metrics=ht-camera.temperature&from=2026-12-18T00:00:00Z&to=2026-12-18T01:00:00Z' });
    expect(series.json()).toMatchObject({ step: 'raw', series: [{ key: 'ht-camera.temperature', points: [] }] });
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

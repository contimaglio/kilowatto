/**
 * API HTTP (spec §8.3) + file statici dell'interfaccia + ingest dello Shelly H&T.
 */
import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import type pg from 'pg';
import type { AppConfig } from '../config.js';
import type { Registry } from '../db/registry.js';
import { computeFlows } from '../compute/derived.js';
import { isOnline, type Driver } from '../drivers/types.js';
import type { ShellyHtDriver } from '../drivers/shelly/ht.js';
import type { ShellyRelayDriver } from '../drivers/shelly/relay.js';
import { CommandRefused, type VimarThermostatDriver } from '../drivers/vimar/thermostat.js';
import { createLogger } from '../logger.js';
import { metricKey } from '../metrics.js';
import { autoStep, type Period, type QueryService, type Step } from '../queries.js';
import type { Store } from '../store.js';
import type { TestResult } from '../alerts/telegram.js';

const log = createLogger('api');

export interface BackupStatus {
  time: number;
  ok: boolean;
  message: string | null;
  bytes: number | null;
}

export interface ActiveAlert {
  id: string;
  since: number;
  message: string;
}

export interface ApiDeps {
  cfg: AppConfig;
  pool: pg.Pool;
  registry: Registry;
  store: Store;
  queries: QueryService;
  drivers: Driver[];
  htDrivers: ShellyHtDriver[];
  /** Relè comandabili dall'interfaccia. */
  relays: ShellyRelayDriver[];
  /** Termostati comandabili dall'interfaccia. */
  thermostats: VimarThermostatDriver[];
  inverterCode: string | null;
  backupStatus: () => BackupStatus | null;
  activeAlerts: () => ActiveAlert[];
  /** Notifica di prova (menu Sistema). Assente nei test che non la usano. */
  telegram?: { configured: boolean; test: () => Promise<TestResult> };
}

/** Intervallo minimo tra due notifiche di prova: l'interfaccia non ha autenticazione. */
const TELEGRAM_TEST_INTERVAL_MS = 60_000;

/** Indirizzi ammessi per l'ingest: LAN, loopback, Tailscale (100.64.0.0/10), reti Docker. */
export function isPrivateIp(ip: string): boolean {
  const v = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (v === '::1' || v === '127.0.0.1') return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) return v.startsWith('fd') || v.startsWith('fe80:');
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export function buildLive(deps: ApiDeps) {
  const now = Date.now();
  const values = deps.store.liveSnapshot();
  let flows = null;
  const inv = deps.inverterCode;
  if (inv) {
    const fresh = (code: string) => {
      const v = values[metricKey(inv, code)];
      return v && now - v.t < 60_000 ? v.v : undefined;
    };
    const pv = fresh('pv_power');
    const bat = fresh('battery_power');
    const grid = fresh('grid_power');
    const house = fresh('house_power');
    if (pv !== undefined && bat !== undefined && grid !== undefined && house !== undefined) {
      flows = computeFlows(pv, bat, grid, house);
    }
  }
  return {
    t: now,
    values,
    flows,
    info: deps.store.infoSnapshot(),
    devices: deps.drivers.map((d) => {
      const s = d.status();
      return { code: d.code, name: d.name, online: isOnline(s, now), lastSuccess: s.lastSuccess, lastError: s.lastError };
    }),
    alerts: deps.activeAlerts(),
    backup: deps.backupStatus(),
    buffer: { pending: deps.store.pendingCount(), lastFlushAt: deps.store.lastFlushAt, lastFlushError: deps.store.lastFlushError },
  };
}

export async function createServer(deps: ApiDeps): Promise<{ app: FastifyInstance; closeStreams: () => void }> {
  const app = Fastify({ logger: false, trustProxy: false });
  const streams = new Set<FastifyReply>();

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) log.warnThrottled(`err:${err.message}`, 'errore nella richiesta', err);
    void reply.status(status).send({ error: err.message });
  });

  // --- Ingest Shelly H&T (spec §3.3): risposta immediata, senza corpo ---
  app.get<{ Querystring: { id?: string; temp?: string; hum?: string } }>('/ingest/ht', async (req, reply) => {
    if (!isPrivateIp(req.ip)) return reply.status(403).send();
    const driver = deps.htDrivers.find((d) => d.shellyId === req.query.id);
    if (!driver) {
      log.warnThrottled(`ht-unknown:${req.query.id}`, `report da un H&T non configurato: id=${req.query.id}`);
      return reply.status(404).send();
    }
    const res = driver.ingest(req.query);
    return reply.status(res === 'ok' ? 200 : 400).send();
  });

  // --- API ---
  app.get('/api/meta', async () => ({
    timezone: deps.cfg.timezone,
    inverter: deps.inverterCode,
    variant: deps.cfg.kpi.yield_includes_battery ? 'B' : 'A',
    gridImportThresholdW: deps.cfg.alerts.grid_import.threshold_w,
    stringDeviationPct: deps.cfg.alerts.strings.deviation_pct,
    stringMinPvW: deps.cfg.alerts.strings.min_pv_w,
    telegramConfigured: deps.telegram?.configured ?? false,
    devices: deps.drivers.map((d) => ({ code: d.code, name: d.name, driver: d.registration().driver })),
    metrics: deps.registry.all().map((m) => ({
      key: m.key,
      device: m.deviceCode,
      code: m.def.code,
      name: m.def.name,
      unit: m.def.unit ?? null,
      kind: m.def.kind,
      agg: m.def.agg,
    })),
    consumers: deps.queries.consumerCounters(),
  }));

  app.get('/api/live', async () => buildLive(deps));

  app.get('/api/stream', (req, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.hijack();
    reply.raw.write(`retry: 5000\nevent: live\ndata: ${JSON.stringify(buildLive(deps))}\n\n`);
    streams.add(reply);
    req.raw.on('close', () => streams.delete(reply));
  });

  app.get<{ Querystring: { metrics?: string; from?: string; to?: string; step?: string } }>('/api/series', async (req, reply) => {
    const keys = (req.query.metrics ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const to = req.query.to ? Date.parse(req.query.to) : Date.now();
    const from = req.query.from ? Date.parse(req.query.from) : to - 24 * 3600_000;
    if (!keys.length || Number.isNaN(from) || Number.isNaN(to) || from >= to) {
      return reply.status(400).send({ error: 'parametri non validi: metrics, from, to (ISO 8601)' });
    }
    const reqStep = req.query.step ?? 'auto';
    const step: Step = reqStep === 'auto' ? autoStep(from, to) : (reqStep as Step);
    if (!['raw', '5m', '1h', '1d'].includes(step)) return reply.status(400).send({ error: 'step non valido' });
    if (step === 'raw' && to - from > 3 * 86_400_000) return reply.status(400).send({ error: 'step raw ammesso al massimo su 3 giorni' });
    return { step, from, to, series: await deps.queries.series(keys, from, to, step) };
  });

  app.get<{ Querystring: { period?: string; date?: string } }>('/api/kpi', async (req, reply) => {
    const period = (req.query.period ?? 'day') as Period;
    if (!['day', 'month', 'year'].includes(period)) return reply.status(400).send({ error: 'period non valido' });
    const date = req.query.date ?? new Date().toISOString().slice(0, 10);
    const battery = deps.inverterCode
      ? (deps.store.infoSnapshot()[`${deps.inverterCode}.battery`] as { capacityKwh?: number } | undefined)
      : undefined;
    try {
      return await deps.queries.kpi(period, date, battery?.capacityKwh);
    } catch (err) {
      if ((err as Error).message.startsWith('data non valida')) return reply.status(400).send({ error: (err as Error).message });
      throw err;
    }
  });

  app.get<{ Querystring: { from?: string; to?: string; metric?: string } }>('/api/events', async (req) => {
    const to = req.query.to ? Date.parse(req.query.to) : Date.now();
    const from = req.query.from ? Date.parse(req.query.from) : to - 30 * 86_400_000;
    return deps.queries.events(from, to, req.query.metric);
  });

  let lastTelegramTest = 0;
  app.post('/api/telegram/test', async (req, reply) => {
    if (!isPrivateIp(req.ip)) return reply.status(403).send({ ok: false, error: 'consentito solo da LAN o Tailscale' });
    if (!deps.telegram) return reply.status(404).send({ ok: false, error: 'non disponibile' });
    const wait = lastTelegramTest + TELEGRAM_TEST_INTERVAL_MS - Date.now();
    if (wait > 0) {
      return reply.status(429).send({ ok: false, error: `riprova tra ${Math.ceil(wait / 1000)} s` });
    }
    lastTelegramTest = Date.now();
    const res = await deps.telegram.test();
    if (!res.ok) log.warn(`notifica di prova fallita: ${res.error}`);
    return reply.status(res.ok ? 200 : 502).send(res);
  });

  // Il corpo deve essere JSON: così un sito esterno aperto nel browser non può inviare il comando
  // senza preflight CORS, che qui non viene mai concesso.
  app.post<{ Params: { code: string }; Body: { on?: unknown } | null }>('/api/relay/:code', async (req, reply) => {
    if (!isPrivateIp(req.ip)) return reply.status(403).send({ error: 'consentito solo da LAN o Tailscale' });
    const relay = deps.relays.find((r) => r.code === req.params.code);
    if (!relay) return reply.status(404).send({ error: 'relè sconosciuto' });
    const on = req.body?.on;
    if (typeof on !== 'boolean') return reply.status(400).send({ error: 'corpo non valido: {"on": true|false}' });
    try {
      return { on: await relay.turn(on), t: Date.now() };
    } catch (err) {
      log.warn(`comando a ${relay.name} fallito`, err);
      return reply.status(502).send({ error: (err as Error).message });
    }
  });

  // {"setpoint": 20.5} = temperatura a tempo; {"resume": true} = ritorno al programma. JSON come sopra.
  app.post<{ Params: { code: string }; Body: { setpoint?: unknown; resume?: unknown } | null }>('/api/thermostat/:code', async (req, reply) => {
    if (!isPrivateIp(req.ip)) return reply.status(403).send({ error: 'consentito solo da LAN o Tailscale' });
    const thermostat = deps.thermostats.find((t) => t.code === req.params.code);
    if (!thermostat) return reply.status(404).send({ error: 'termostato sconosciuto' });
    const { setpoint, resume } = req.body ?? {};
    if ((typeof setpoint === 'number') === (resume === true)) {
      return reply.status(400).send({ error: 'corpo non valido: {"setpoint": °C} oppure {"resume": true}' });
    }
    try {
      if (typeof setpoint === 'number') await thermostat.setTimed(setpoint);
      else await thermostat.resumeProgram();
      return buildLive(deps);
    } catch (err) {
      if (err instanceof CommandRefused) return reply.status(409).send({ error: err.message });
      log.warn(`comando a ${thermostat.name} fallito`, err);
      return reply.status(502).send({ error: (err as Error).message });
    }
  });

  app.get('/api/health', async (_req, reply) => {
    let db = true;
    try {
      await deps.pool.query('SELECT 1');
    } catch {
      db = false;
    }
    const live = buildLive(deps);
    return reply.status(db ? 200 : 503).send({ ok: db, db, devices: live.devices, backup: live.backup, buffer: live.buffer });
  });

  // --- Interfaccia (build statica di web/) ---
  if (existsSync(deps.cfg.env.PUBLIC_DIR)) {
    await app.register(fastifyStatic, { root: deps.cfg.env.PUBLIC_DIR, prefix: '/' });
  } else {
    log.warn(`cartella dell'interfaccia non trovata: ${deps.cfg.env.PUBLIC_DIR}`);
  }

  // Aggiornamento tempo reale: ogni 10 s, 2 s dopo il tick dell'inverter.
  let timer: NodeJS.Timeout | null = null;
  const broadcast = () => {
    if (streams.size > 0) {
      const msg = `event: live\ndata: ${JSON.stringify(buildLive(deps))}\n\n`;
      for (const s of streams) s.raw.write(msg);
    }
    timer = setTimeout(broadcast, 10_000 - ((Date.now() - 2000) % 10_000));
  };
  timer = setTimeout(broadcast, 10_000 - ((Date.now() - 2000) % 10_000));

  const closeStreams = () => {
    if (timer) clearTimeout(timer);
    for (const s of streams) s.raw.end();
    streams.clear();
  };
  return { app, closeStreams };
}

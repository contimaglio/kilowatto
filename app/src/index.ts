/**
 * kilowatto — avvio dell'applicazione: collector, buffer, API/UI, alert, backup.
 *
 * Uso:
 *   node dist/index.js          avvia il servizio
 *   node dist/index.js tv-pair  abbina la TV LG e mostra la chiave per .env
 *   node dist/index.js backup   esegue subito un backup ed esce (utile per provarlo)
 */
import { Cron } from 'croner';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createPool, waitForDb } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { pruneEvents } from './db/retention.js';
import { Registry } from './db/registry.js';
import { Store } from './store.js';
import type { Driver } from './drivers/types.js';
import { HuaweiDriver } from './drivers/huawei/driver.js';
import { ShellyEmDriver } from './drivers/shelly/em.js';
import { RefossEm06pDriver } from './drivers/refoss/em06p.js';
import { ShellyHtDriver } from './drivers/shelly/ht.js';
import { ShellyRelayDriver } from './drivers/shelly/relay.js';
import { VimarAccount } from './drivers/vimar/account.js';
import { VimarThermostatDriver } from './drivers/vimar/thermostat.js';
import { ToscanaDriver } from './drivers/toscana/driver.js';
import { InternetDriver } from './drivers/internet/driver.js';
import { LgTvDriver } from './drivers/lg/driver.js';
import { pair } from './drivers/lg/webos.js';
import { DerivedService } from './compute/derived-service.js';
import { SurplusService } from './control/surplus.js';
import { metricKey } from './metrics.js';
import { TelegramNotifier } from './alerts/telegram.js';
import { AlertEngine } from './alerts/engine.js';
import { recordStart, recordStop, sendStartupNotice } from './alerts/startup.js';
import { BackupService } from './backup/backup.js';
import { QueryService } from './queries.js';
import { createServer } from './api/server.js';

const log = createLogger('main');

async function main(): Promise<void> {
  const cfg = loadConfig();

  // --- Comando "telegram-test": invia una notifica di prova ed esce (non serve il DB) ---
  if (process.argv[2] === 'telegram-test') {
    const res = await new TelegramNotifier(cfg.env.TELEGRAM_BOT_TOKEN, cfg.env.TELEGRAM_CHAT_ID).test();
    process.stdout.write((res.ok ? 'notifica inviata' : `invio fallito: ${res.error}`) + '\n');
    process.exit(res.ok ? 0 : 1);
  }

  // --- Comando "tv-pair": abbina la TV LG (da accettare con il telecomando) ed esce ---
  if (process.argv[2] === 'tv-pair') {
    const host = process.argv[3] ?? cfg.devices.find((d) => d.driver === 'lg-webos')?.host;
    if (!host) throw new Error('indirizzo della TV mancante: impostare LG_TV_HOST in .env');
    process.stdout.write('Accetta la richiesta sullo schermo della TV entro 60 secondi...\n');
    process.stdout.write(`Abbinata. Aggiungi in .env:\nLG_TV_KEY=${await pair(host)}\n`);
    process.exit(0);
  }

  const pool = createPool();
  await waitForDb(pool);
  const applied = await runMigrations(pool);
  if (applied.length) log.info(`migrazioni applicate: ${applied.join(', ')}`);

  const notifier = new TelegramNotifier(cfg.env.TELEGRAM_BOT_TOKEN, cfg.env.TELEGRAM_CHAT_ID);

  // --- Comando "backup": esegue un backup ed esce ---
  if (process.argv[2] === 'backup') {
    const backup = new BackupService(pool, backupOptions(cfg));
    const res = await backup.run();
    await pool.end();
    process.stdout.write(JSON.stringify(res) + '\n');
    process.exit(res.ok ? 0 : 1);
  }

  const registry = new Registry();
  const store = new Store(registry, { maxBufferAgeMs: cfg.env.BUFFER_MAX_AGE_MIN * 60_000 });

  // --- Dispositivi ---
  const drivers: Driver[] = [];
  const htDrivers: ShellyHtDriver[] = [];
  const relays: ShellyRelayDriver[] = [];
  const thermostats: VimarThermostatDriver[] = [];
  /** Un solo accesso per account, condiviso tra i termostati. */
  const vimarAccounts = new Map<string, VimarAccount>();
  const submeterKeys: string[] = [];
  let inverterCode: string | null = null;
  for (const d of cfg.devices) {
    switch (d.driver) {
      case 'huawei-modbus':
        if (inverterCode) throw new Error('è supportato un solo inverter');
        inverterCode = d.code;
        drivers.push(new HuaweiDriver(d, store, cfg.alerts));
        break;
      case 'shelly-gen1-em': {
        const em = new ShellyEmDriver(d, store, cfg.alerts);
        submeterKeys.push(...em.powerMetricKeys());
        drivers.push(em);
        break;
      }
      case 'refoss-em06p': {
        const rf = new RefossEm06pDriver(d, store, cfg.alerts);
        submeterKeys.push(...rf.powerMetricKeys());
        drivers.push(rf);
        break;
      }
      case 'shelly-gen1-ht': {
        const ht = new ShellyHtDriver(d, store, cfg.alerts);
        htDrivers.push(ht);
        drivers.push(ht);
        break;
      }
      case 'shelly-gen1-relay': {
        // Niente submeterKeys: il circuito delle luci è già misurato dal Refoss.
        const relay = new ShellyRelayDriver(d, store, cfg.alerts);
        relays.push(relay);
        drivers.push(relay);
        break;
      }
      case 'vimar-thermostat': {
        const account = vimarAccounts.get(d.email) ?? new VimarAccount(d.email, d.password);
        vimarAccounts.set(d.email, account);
        const thermostat = new VimarThermostatDriver(d, store, cfg.alerts, account);
        thermostats.push(thermostat);
        drivers.push(thermostat);
        break;
      }
      case 'toscana-cfr':
        drivers.push(new ToscanaDriver(d, store, cfg.alerts, cfg.timezone));
        break;
      case 'internet-dns':
        drivers.push(new InternetDriver(d, store, cfg.alerts));
        break;
      case 'lg-webos':
        drivers.push(new LgTvDriver(d, store));
        break;
    }
  }
  const derived = new DerivedService(store, inverterCode ? metricKey(inverterCode, 'house_power') : null, submeterKeys);

  const surplus =
    cfg.surplus.enabled && inverterCode && thermostats.length
      ? new SurplusService(cfg.surplus, store, inverterCode, thermostats, cfg.timezone, notifier)
      : null;

  await registry.sync(pool, [...drivers.map((d) => d.registration()), derived.registration(), ...(surplus ? [surplus.registration()] : [])]);
  await store.seedFromDb(pool);

  // --- Alert e backup ---
  const alerts = new AlertEngine(cfg.alerts, store, registry, drivers, notifier, {
    inverterCode,
    submeterPowerKeys: submeterKeys,
    tz: cfg.timezone,
    diskPath: cfg.env.DISK_PATH,
  });
  alerts.start();

  const backup = new BackupService(pool, backupOptions(cfg), (ok, msg) => alerts.backupResult(ok, msg));
  await backup.loadLastStatus();
  let backupCron: Cron | null = null;
  if (cfg.env.BACKUP_ENABLED) {
    backupCron = new Cron(cfg.env.BACKUP_CRON, { timezone: cfg.timezone, protect: true }, async () => {
      await store.flush(pool); // il dump include anche gli ultimi dati
      await backup.run();
    });
  } else {
    log.warn('backup disattivato (BACKUP_ENABLED=false)');
  }

  // --- Storico delle app della TV: si cancella da solo (all'avvio e ogni notte, prima del backup) ---
  const pruneTvApps = async () => {
    for (const d of cfg.devices) {
      if (d.driver === 'lg-webos') await pruneEvents(pool, registry.require(metricKey(d.code, 'app')).id, d.app_history_days);
    }
  };
  await pruneTvApps();
  const pruneCron = new Cron('15 3 * * *', { timezone: cfg.timezone, protect: true }, pruneTvApps);

  // --- API e interfaccia ---
  const queries = new QueryService(pool, registry, store, cfg.timezone, inverterCode, cfg.kpi.yield_includes_battery);
  const { app, closeStreams } = await createServer({
    cfg,
    pool,
    registry,
    store,
    queries,
    drivers,
    htDrivers,
    relays,
    thermostats,
    inverterCode,
    backupStatus: () => backup.lastStatus(),
    activeAlerts: () => alerts.active(),
    telegram: { configured: notifier.configured, test: () => notifier.test() },
  });
  await app.listen({ host: cfg.env.HTTP_HOST, port: cfg.env.HTTP_PORT });
  log.info(`in ascolto su ${cfg.env.HTTP_HOST}:${cfg.env.HTTP_PORT}`);

  // --- Avvio acquisizione e scrittura a blocchi ---
  for (const d of drivers) d.start();
  derived.start();
  surplus?.start();
  const flushTimer = setInterval(() => void store.flush(pool), cfg.env.FLUSH_INTERVAL_SEC * 1000);

  // --- Notifica di avvio (rivela blackout e crash): in background, ripete finché la rete torna ---
  const startupAbort = new AbortController();
  let runId: number | null = null;
  try {
    const start = await recordStart(pool, cfg.env.FLUSH_INTERVAL_SEC);
    runId = start.runId;
    void sendStartupNotice(notifier, start.info, { tz: cfg.timezone, signal: startupAbort.signal });
  } catch (err) {
    log.error('registrazione dell\'avvio fallita: nessuna notifica di avvio', err);
  }

  // --- Arresto ordinato: flush del buffer su SIGTERM (spec §5.2) ---
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.warn(`${signal}: arresto in corso, scrittura del buffer`);
    clearInterval(flushTimer);
    startupAbort.abort();
    backupCron?.stop();
    pruneCron.stop();
    derived.stop();
    surplus?.stop();
    alerts.stop();
    await Promise.allSettled(drivers.map((d) => d.stop()));
    closeStreams();
    await app.close().catch(() => undefined);
    await store.flush(pool);
    if (store.pendingCount() > 0) await store.flush(pool);
    if (runId !== null) await recordStop(pool, runId).catch((err) => log.error('arresto non registrato', err));
    await pool.end().catch(() => undefined);
    log.warn(`arresto completato (righe non scritte: ${store.pendingCount()})`);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

function backupOptions(cfg: ReturnType<typeof loadConfig>) {
  return {
    dir: cfg.env.BACKUP_DIR,
    envFile: cfg.env.ENV_FILE,
    configDir: cfg.env.CONFIG_DIR,
    keepDaily: cfg.env.BACKUP_KEEP_DAILY,
    keepWeekly: cfg.env.BACKUP_KEEP_WEEKLY,
    tz: cfg.timezone,
  };
}

main().catch((err) => {
  log.error('avvio fallito', err);
  process.exit(1);
});

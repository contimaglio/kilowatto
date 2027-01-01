/**
 * Configurazione: variabili d'ambiente (.env, segreti e parametri di rete) +
 * config/devices.yaml (dispositivi, KPI, soglie degli alert). Spec §2.
 *
 * Nel YAML si possono usare riferimenti a variabili d'ambiente: ${NOME} o ${NOME:-default}.
 */
import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

const intLike = z.coerce.number().int();
const numLike = z.coerce.number();

const huaweiDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('huawei-modbus'),
  name: z.string(),
  host: z.string().min(1),
  port: intLike.default(6607),
  unit_id: intLike.min(0).max(255).default(0),
  timeout_ms: intLike.default(5000),
  connect_delay_ms: intLike.default(1000),
  request_delay_ms: intLike.default(50),
  /** Capacità nominale della batteria (kWh). Se assente si legge dal registro 37758. */
  battery_capacity_kwh: numLike.positive().optional(),
});

const shellyEmChannel = z.object({
  index: intLike.min(0).max(1),
  code: z.string().min(1),
  name: z.string(),
  voltage: z.boolean().default(false),
});

const shellyEmDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('shelly-gen1-em'),
  name: z.string(),
  host: z.string().min(1),
  interval_sec: intLike.min(5).default(60),
  timeout_ms: intLike.default(5000),
  /** Negativi fino a questo valore (W) sono rumore e diventano 0; quelli più grandi restano (pinza al contrario?). */
  noise_floor_w: numLike.min(0).default(10),
  channels: z.array(shellyEmChannel).min(1),
});

/** Etichette fisiche dei 6 canali dell'EM06P, nell'ordine degli id RPC em:1..em:6. */
export const REFOSS_CHANNELS = ['A1', 'B1', 'C1', 'A2', 'B2', 'C2'] as const;

const refossChannel = z.object({
  channel: z.enum(REFOSS_CHANNELS),
  code: z.string().min(1),
  name: z.string(),
  /** Pinza montata al contrario: si cambia il segno della potenza. */
  invert: z.boolean().default(false),
});

const refossEm06pDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('refoss-em06p'),
  name: z.string(),
  host: z.string().min(1),
  interval_sec: intLike.min(5).default(60),
  timeout_ms: intLike.default(5000),
  /** Negativi fino a questo valore (W) sono rumore e diventano 0; quelli più grandi restano (pinza al contrario?). */
  noise_floor_w: numLike.min(0).default(10),
  channels: z.array(refossChannel).min(1).max(6),
});

const shellyHtDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('shelly-gen1-ht'),
  name: z.string(),
  /** Valore del parametro `id` inviato dal dispositivo (es. shellyht-D46C67). */
  shelly_id: z.string().min(1),
  /** Intervallo atteso tra due report (min): 10 con External power supply. */
  expected_interval_min: numLike.positive().default(10),
});

/** Relè comandabile (Shelly 1PM). Il programma orario resta sul dispositivo. */
const shellyRelayDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('shelly-gen1-relay'),
  name: z.string(),
  host: z.string().min(1),
  interval_sec: intLike.min(5).default(10),
  timeout_ms: intLike.default(5000),
});

/** Termostato Wi-Fi Vimar 02912, letto e comandato dal cloud Vimar View (API non ufficiale). */
const vimarThermostatDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('vimar-thermostat'),
  name: z.string(),
  /** Nome del termostato nell'app View. */
  thermostat: z.string().min(1),
  /** Account MyVimar. Vuoti = termostato non letto, senza bloccare l'avvio. */
  email: z.string().default(''),
  password: z.coerce.string().default(''),
  interval_sec: intLike.min(30).default(60),
  /** Più lungo degli altri: dipende da internet e dal cloud, un'interruzione breve non è un guasto. */
  offline_min: numLike.positive().default(60),
});

/** TV LG webOS: accesa/spenta e app in uso. Vuoti = TV non letta, senza bloccare l'avvio. */
const lgTvDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('lg-webos'),
  name: z.string(),
  host: z.string().default(''),
  /** Chiave ottenuta con il comando tv-pair. */
  key: z.string().default(''),
  /** Giorni di storico delle app usate, poi si cancella. */
  app_history_days: intLike.min(1).default(30),
  interval_sec: intLike.min(10).default(30),
  timeout_ms: intLike.default(5000),
});

const toscanaDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('toscana-cfr'),
  name: z.string(),
  station_id: z.string().min(1),
  url: z.string().default('https://cfr.toscana.it/monitoraggio/actions.php?action=station&id={station}'),
  schedule: z.string().default('10,25,40,55 * * * *'),
  retry_delay_sec: intLike.default(120),
  max_retries: intLike.default(2),
  timeout_ms: intLike.default(15000),
});

/** Qualità della connessione internet, misurata con richieste DNS via UDP. */
const internetDevice = z.object({
  code: z.string().min(1),
  driver: z.literal('internet-dns'),
  name: z.string(),
  interval_sec: intLike.min(10).default(30),
  timeout_ms: intLike.min(100).max(3000).default(2000),
  /** Interrogati a turno: se uno solo non risponde, la linea non è considerata assente. */
  servers: z.array(z.ipv4()).min(1).default(['1.1.1.1', '8.8.8.8']),
  /** Nome richiesto: uno con una risposta corta e sempre in cache. */
  query: z.string().regex(/^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/i).default('dns.google'),
});

const deviceSchema = z.discriminatedUnion('driver', [huaweiDevice, shellyEmDevice, refossEm06pDevice, shellyHtDevice, shellyRelayDevice, vimarThermostatDevice, toscanaDevice, internetDevice, lgTvDevice]);

const DEFAULT_NORMAL_STATES = [
  0x0000, 0x0001, 0x0002, 0x0003, 0x0100, 0x0200, 0x0201, 0x0202, 0x0401, 0x0402, 0x0403, 0x0404, 0x0405,
  0x0500, 0x0501, 0x0600, 0x0700, 0x0800, 0x0900, 0xa000,
];

const alertsSchema = z.object({
  grid_import: z
    .object({
      threshold_w: numLike.default(3500),
      release_w: numLike.default(3300),
      consecutive: intLike.min(1).default(2),
      repeat_min: numLike.default(5),
      release_sec: numLike.default(60),
    })
    .prefault({}),
  strings: z
    .object({
      min_pv_w: numLike.default(500),
      deviation_pct: numLike.default(10),
      duration_min: intLike.default(15),
    })
    .prefault({}),
  offline: z
    .object({
      polling_min: numLike.default(10),
      push_intervals: numLike.default(3),
      toscana_cycles: intLike.default(3),
    })
    .prefault({}),
  /**
   * Tensione fuori dai limiti, sulla media mobile (come la protezione 59.S1 della CEI 0-21, che
   * stacca l'inverter oltre 253 V di media su 10 min). Alta: tensione all'inverter (32066);
   * bassa: tensione al contatore (37101). 207 V = 230 V − 10 % (EN 50160).
   */
  voltage: z
    .object({
      high_v: numLike.default(250),
      low_v: numLike.default(207),
      window_min: numLike.positive().default(10),
      hysteresis_v: numLike.min(0).default(2),
    })
    .prefault({}),
  inverter_normal_states: z.array(intLike).default(DEFAULT_NORMAL_STATES),
  disk_free_pct: numLike.default(15),
});

/** Surplus fotovoltaico alla pompa di calore, attraverso i termostati (spec §4.4). */
const surplusSchema = z.object({
  enabled: z.boolean().default(false),
  /** Parte se l'immissione resta sopra start_export_w per start_min, con la batteria almeno a start_soc_pct. */
  start_export_w: numLike.positive().default(1500),
  start_min: numLike.positive().default(10),
  start_soc_pct: numLike.min(0).max(100).default(95),
  /** Aumento rispetto al programma e temperatura massima (°C). */
  raise_c: numLike.min(0.5).max(3).default(2),
  max_c: numLike.min(15).max(23).default(21.5),
  /** Finisce se per stop_min la casa consuma in media più della produzione, ma non prima di min_on_min. */
  stop_min: numLike.positive().default(10),
  min_on_min: numLike.min(0).default(30),
  /** Messaggio Telegram all'inizio e alla fine. */
  notify: z.boolean().default(true),
});

const fileSchema = z.object({
  timezone: z.string().default('Europe/Rome'),
  devices: z.array(deviceSchema).min(1),
  kpi: z
    .object({
      /** TODO spec §4.3: true se 32106/32114 includono la scarica della batteria (variante B). */
      yield_includes_battery: z.boolean().default(false),
    })
    .prefault({}),
  surplus: surplusSchema.prefault({}),
  alerts: alertsSchema.prefault({}),
});

export type HuaweiDeviceConfig = z.infer<typeof huaweiDevice>;
export type ShellyEmDeviceConfig = z.infer<typeof shellyEmDevice>;
export type RefossEm06pDeviceConfig = z.infer<typeof refossEm06pDevice>;
export type ShellyHtDeviceConfig = z.infer<typeof shellyHtDevice>;
export type ShellyRelayDeviceConfig = z.infer<typeof shellyRelayDevice>;
export type VimarThermostatDeviceConfig = z.infer<typeof vimarThermostatDevice>;
export type ToscanaDeviceConfig = z.infer<typeof toscanaDevice>;
export type InternetDeviceConfig = z.infer<typeof internetDevice>;
export type LgTvDeviceConfig = z.infer<typeof lgTvDevice>;
export type DeviceConfig = z.infer<typeof deviceSchema>;
export type SurplusConfig = z.infer<typeof surplusSchema>;
export type AlertsConfig = z.infer<typeof alertsSchema>;
export type FileConfig = z.infer<typeof fileSchema>;

const envSchema = z.object({
  HTTP_HOST: z.string().default('0.0.0.0'),
  HTTP_PORT: intLike.default(3000),
  DEVICES_FILE: z.string().default('/app/config/devices.yaml'),
  CONFIG_DIR: z.string().default('/app/config'),
  PUBLIC_DIR: z.string().default('/app/public'),
  FLUSH_INTERVAL_SEC: intLike.min(1).default(300),
  BUFFER_MAX_AGE_MIN: intLike.min(1).default(60),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  BACKUP_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  /** Nel container: la cartella backup/ del progetto e il file .env, montati dal compose. */
  BACKUP_DIR: z.string().default('/backup'),
  ENV_FILE: z.string().default('/app/.env'),
  BACKUP_CRON: z.string().default('30 3 * * *'),
  BACKUP_KEEP_DAILY: intLike.default(7),
  BACKUP_KEEP_WEEKLY: intLike.default(4),
  /** Percorso di cui controllare lo spazio libero (nel container: il volume dei dati montato su /data). */
  DISK_PATH: z.string().default('/'),
});

export type EnvConfig = z.infer<typeof envSchema>;

export interface AppConfig extends FileConfig {
  env: EnvConfig;
}

/** Sostituisce ${NOME} e ${NOME:-default} con le variabili d'ambiente. */
export function substituteEnv(text: string, env: NodeJS.ProcessEnv = process.env): string {
  return text.replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g, (_m, name: string, def: string | undefined) => {
    const v = env[name];
    if (v !== undefined && v !== '') return v;
    if (def !== undefined) return def;
    throw new Error(`Variabile d'ambiente mancante: ${name}`);
  });
}

/**
 * Applica substituteEnv ai soli valori stringa, dopo il parsing: così i commenti del YAML
 * possono citare ${...} e un valore sostituito non può alterare la struttura del documento.
 */
function substituteDeep(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === 'string') return substituteEnv(value, env);
  if (Array.isArray(value)) return value.map((v) => substituteDeep(v, env));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substituteDeep(v, env)]));
  }
  return value;
}

export function parseFileConfig(yamlText: string, env: NodeJS.ProcessEnv = process.env): FileConfig {
  const raw = substituteDeep(parseYaml(yamlText), env);
  const res = fileSchema.safeParse(raw);
  if (!res.success) {
    throw new Error('devices.yaml non valido:\n' + z.prettifyError(res.error));
  }
  const codes = new Set<string>();
  for (const d of res.data.devices) {
    if (codes.has(d.code)) throw new Error(`devices.yaml: codice dispositivo duplicato "${d.code}"`);
    codes.add(d.code);
  }
  return res.data;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsedEnv = envSchema.safeParse(env);
  if (!parsedEnv.success) {
    throw new Error('Variabili d\'ambiente non valide:\n' + z.prettifyError(parsedEnv.error));
  }
  const text = readFileSync(parsedEnv.data.DEVICES_FILE, 'utf8');
  return { ...parseFileConfig(text, env), env: parsedEnv.data };
}

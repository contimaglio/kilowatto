/**
 * Mappa dei registri Huawei SUN2000 / LUNA2000 / smart meter (spec §3.1).
 * Tipi e gain verificati contro il test di lettura (es. 32106 = 1483742 → 14837.42 kWh).
 */
import type { MetricDef } from '../../metrics.js';

export type RegType = 'U16' | 'I16' | 'U32' | 'I32';
/** fast = 10 s, minute = 1 min, counter = 5 min, optional = 1 min, ma un errore non ferma le altre letture. */
export type RegGroup = 'fast' | 'minute' | 'counter' | 'optional';

export interface RegisterDef {
  address: number;
  type: RegType;
  gain: number;
  group: RegGroup;
  metric: MetricDef;
}

export const regLength = (t: RegType): number => (t === 'U32' || t === 'I32' ? 2 : 1);

/** Decodifica un valore a partire dai registri grezzi (big-endian, word alta per prima). */
export function decode(type: RegType, regs: number[], offset = 0): number {
  const hi = regs[offset] ?? 0;
  switch (type) {
    case 'U16':
      return hi;
    case 'I16':
      return hi >= 0x8000 ? hi - 0x10000 : hi;
    case 'U32':
      return hi * 0x10000 + (regs[offset + 1] ?? 0);
    case 'I32': {
      const u = hi * 0x10000 + (regs[offset + 1] ?? 0);
      return u >= 0x80000000 ? u - 0x100000000 : u;
    }
  }
}

const W = (code: string, name: string, min: number, max: number): MetricDef => ({
  code,
  name,
  unit: 'W',
  kind: 'gauge',
  agg: 'avg',
  min,
  max,
});

const kWhCounter = (code: string, name: string, maxRatePerHour: number, resetsDaily = false): MetricDef => ({
  code,
  name,
  unit: 'kWh',
  kind: 'counter',
  agg: 'delta',
  min: 0,
  maxRatePerHour,
  ...(resetsDaily ? { resetsDaily } : {}),
});

const state = (code: string, name: string): MetricDef => ({ code, name, kind: 'state', agg: 'none', min: 0, max: 0xffff });

export const REGISTERS: RegisterDef[] = [
  // --- 10 s ---
  { address: 32064, type: 'I32', gain: 1, group: 'fast', metric: W('pv_power', 'Potenza dai pannelli (DC)', -100, 12000) },
  { address: 32080, type: 'I32', gain: 1, group: 'fast', metric: W('ac_power', 'Potenza attiva in uscita AC', -12000, 12000) },
  { address: 37765, type: 'I32', gain: 1, group: 'fast', metric: W('battery_power', 'Potenza batteria (>0 carica)', -12000, 12000) },
  { address: 37113, type: 'I32', gain: 1, group: 'fast', metric: W('grid_power', 'Potenza rete (>0 immissione)', -25000, 25000) },

  // --- 1 min ---
  { address: 32016, type: 'I16', gain: 10, group: 'minute', metric: { code: 'pv1_voltage', name: 'Tensione stringa PV1', unit: 'V', kind: 'gauge', agg: 'avg', min: 0, max: 1100 } },
  { address: 32017, type: 'I16', gain: 100, group: 'minute', metric: { code: 'pv1_current', name: 'Corrente stringa PV1', unit: 'A', kind: 'gauge', agg: 'avg', min: -1, max: 25 } },
  { address: 32018, type: 'I16', gain: 10, group: 'minute', metric: { code: 'pv2_voltage', name: 'Tensione stringa PV2', unit: 'V', kind: 'gauge', agg: 'avg', min: 0, max: 1100 } },
  { address: 32019, type: 'I16', gain: 100, group: 'minute', metric: { code: 'pv2_current', name: 'Corrente stringa PV2', unit: 'A', kind: 'gauge', agg: 'avg', min: -1, max: 25 } },
  { address: 32114, type: 'U32', gain: 100, group: 'minute', metric: kWhCounter('daily_yield', 'Energia prodotta oggi', 9, true) },
  { address: 32087, type: 'I16', gain: 10, group: 'minute', metric: { code: 'inverter_temp', name: 'Temperatura interna inverter', unit: '°C', kind: 'gauge', agg: 'avg', min: -40, max: 120 } },
  // Tensione ai morsetti dell'inverter: durante l'immissione è più alta di quella al contatore (37101),
  // ed è quella che fa scattare la protezione di massima tensione (CEI 0-21). min 0: in standby può valere 0.
  // 32066 e non 32069: sul monofase L1 il 32069 vale circa metà della tensione di rete (verificato: 113 V
  // contro 230,7 V del 32066 e 230,1 V del contatore).
  { address: 32066, type: 'U16', gain: 10, group: 'minute', metric: { code: 'inverter_voltage', name: 'Tensione all\'inverter', unit: 'V', kind: 'gauge', agg: 'avg', min: 0, max: 300 } },
  { address: 37101, type: 'I32', gain: 10, group: 'minute', metric: { code: 'grid_voltage', name: 'Tensione di rete (contatore)', unit: 'V', kind: 'gauge', agg: 'avg', min: 100, max: 300 } },
  { address: 37760, type: 'U16', gain: 10, group: 'minute', metric: { code: 'soc', name: 'Stato di carica batteria', unit: '%', kind: 'gauge', agg: 'avg', min: 0, max: 100 } },
  { address: 32089, type: 'U16', gain: 1, group: 'minute', metric: state('inverter_status', 'Stato inverter') },
  { address: 32008, type: 'U16', gain: 1, group: 'minute', metric: state('alarm_1', 'Allarmi 1') },
  { address: 32009, type: 'U16', gain: 1, group: 'minute', metric: state('alarm_2', 'Allarmi 2') },
  { address: 32010, type: 'U16', gain: 1, group: 'minute', metric: state('alarm_3', 'Allarmi 3') },
  { address: 37762, type: 'U16', gain: 1, group: 'minute', metric: state('battery_status', 'Stato batteria') },

  // --- 5 min (contatori) ---
  { address: 37784, type: 'U32', gain: 100, group: 'counter', metric: kWhCounter('battery_charge_today', 'Energia caricata oggi', 8, true) },
  { address: 37786, type: 'U32', gain: 100, group: 'counter', metric: kWhCounter('battery_discharge_today', 'Energia scaricata oggi', 8, true) },
  { address: 32106, type: 'U32', gain: 100, group: 'counter', metric: kWhCounter('total_yield', 'Energia prodotta totale', 9) },
  { address: 37119, type: 'I32', gain: 100, group: 'counter', metric: kWhCounter('grid_export_total', 'Energia immessa totale', 12) },
  { address: 37121, type: 'I32', gain: 100, group: 'counter', metric: kWhCounter('grid_import_total', 'Energia prelevata totale', 15) },
  { address: 37780, type: 'U32', gain: 100, group: 'counter', metric: kWhCounter('battery_charge_total', 'Energia caricata totale', 8) },
  { address: 37782, type: 'U32', gain: 100, group: 'counter', metric: kWhCounter('battery_discharge_total', 'Energia scaricata totale', 8) },

  // --- 1 min, facoltativi: non verificati su questo firmware ---
  { address: 37022, type: 'I16', gain: 10, group: 'optional', metric: { code: 'battery_temp', name: 'Temperatura batteria', unit: '°C', kind: 'gauge', agg: 'avg', min: -40, max: 100 } },
  // "Management system status": Huawei non pubblica i valori, si mostra il numero.
  { address: 35127, type: 'U16', gain: 1, group: 'optional', metric: state('cloud_status', 'Connessione al cloud') },
];

/**
 * Segnale Wi-Fi verso il router: registro della SDongle, che ha un unit id suo (di solito 100).
 * Da −100 a 0 = segnale; gli altri valori sono stati della connessione.
 */
export const WIFI_REGISTER = { address: 35104, type: 'I16' as RegType };

export const WIFI_METRICS: MetricDef[] = [
  { code: 'wifi_signal', name: 'Segnale Wi-Fi', unit: 'dBm', kind: 'gauge', agg: 'avg', min: -100, max: 0 },
  state('wifi_status', 'Stato Wi-Fi'),
];

/** Valore di `wifi_status` quando il registro contiene un segnale valido. */
export const WIFI_CONNECTED = 0;

const WIFI_STATUS: Record<number, string> = {
  [WIFI_CONNECTED]: 'Collegato',
  0x7ffc: 'Collegato (segnale non disponibile)',
  0x7ffd: 'In connessione o connessione fallita',
  0x7ffe: 'Scollegato: autenticazione fallita',
  0x7fff: 'Scollegato',
};

/** Metriche calcolate dal driver (spec §4.1, §4.2). */
export const DERIVED_METRICS: MetricDef[] = [
  W('house_power', 'Consumo della casa', 0, 25000),
  W('pv1_power', 'Potenza stringa PV1', -100, 7000),
  W('pv2_power', 'Potenza stringa PV2', -100, 7000),
  { code: 'string_deviation', name: 'Scostamento tra le stringhe', unit: '%', kind: 'gauge', agg: 'avg', min: 0, max: 100 },
];

/** Registri letti una sola volta alla connessione (impostazioni, non serie storiche). */
export const SETTINGS_REGISTERS = {
  ratedCapacityWh: { address: 37758, type: 'U32' as RegType },
  maxSoc: { address: 47081, type: 'U16' as RegType, gain: 10 },
  minSoc: { address: 47082, type: 'U16' as RegType, gain: 10 },
  workingMode: { address: 47086, type: 'U16' as RegType },
};

export interface ReadBlock {
  address: number;
  quantity: number;
  registers: RegisterDef[];
}

/**
 * Raggruppa i registri dello stesso gruppo in blocchi contigui (solo indirizzi esattamente
 * adiacenti: leggere buchi può causare "indirizzo non valido" su alcuni firmware).
 */
export function planReads(regs: RegisterDef[], maxQuantity = 64): ReadBlock[] {
  const sorted = [...regs].sort((a, b) => a.address - b.address);
  const blocks: ReadBlock[] = [];
  for (const r of sorted) {
    const len = regLength(r.type);
    const last = blocks[blocks.length - 1];
    if (last && last.address + last.quantity === r.address && last.quantity + len <= maxQuantity) {
      last.quantity += len;
      last.registers.push(r);
    } else {
      blocks.push({ address: r.address, quantity: len, registers: [r] });
    }
  }
  return blocks;
}

/** Decodifica i valori di un blocco letto. */
export function decodeBlock(block: ReadBlock, regs: number[]): Array<{ reg: RegisterDef; value: number }> {
  return block.registers.map((reg) => ({
    reg,
    value: decode(reg.type, regs, reg.address - block.address) / reg.gain,
  }));
}

// --- Etichette ---

export const INVERTER_STATUS: Record<number, string> = {
  0x0000: 'Standby: inizializzazione',
  0x0001: 'Standby: verifica isolamento',
  0x0002: 'Standby: verifica irraggiamento',
  0x0003: 'Standby: verifica rete',
  0x0100: 'Avvio',
  0x0200: 'In rete',
  0x0201: 'In rete: potenza limitata',
  0x0202: 'In rete: autoriduzione',
  0x0203: 'Funzionamento off-grid',
  0x0300: 'Spento: guasto',
  0x0301: 'Spento: comando',
  0x0302: 'Spento: OVGR',
  0x0303: 'Spento: comunicazione interrotta',
  0x0304: 'Spento: potenza limitata',
  0x0305: 'Spento: avvio manuale richiesto',
  0x0306: 'Spento: sezionatori DC aperti',
  0x0307: 'Spento: arresto rapido',
  0x0308: 'Spento: potenza in ingresso insufficiente',
  0x0401: 'Regolazione di rete: curva cosφ-P',
  0x0402: 'Regolazione di rete: curva Q-U',
  0x0403: 'Regolazione di rete: curva PF-U',
  0x0404: 'Regolazione di rete: contatto pulito',
  0x0405: 'Regolazione di rete: curva Q-P',
  0x0500: 'Pronto per verifica',
  0x0501: 'Verifica in corso',
  0x0600: 'Ispezione',
  0x0700: 'Autotest AFCI',
  0x0800: 'Scansione I-V',
  0x0900: 'Rilevamento ingresso DC',
  0x0a00: 'Off-grid: in carica',
  0xa000: 'Standby: nessun irraggiamento',
};

export const BATTERY_STATUS: Record<number, string> = {
  0: 'Offline',
  1: 'Standby',
  2: 'In funzione',
  3: 'Guasto',
  4: 'Sleep',
};

export const WORKING_MODE: Record<number, string> = {
  0: 'Adattiva',
  1: 'Carica/scarica fissa',
  2: 'Massimo autoconsumo',
  3: 'Fasce orarie (LG)',
  4: 'Tutto in rete',
  5: 'Fasce orarie (LUNA2000)',
};

const hex = (v: number) => '0x' + v.toString(16).padStart(4, '0').toUpperCase();

export function labelFor(code: string, value: number): string {
  if (code === 'inverter_status') return `${INVERTER_STATUS[value] ?? 'Stato sconosciuto'} (${hex(value)})`;
  if (code === 'battery_status') return `${BATTERY_STATUS[value] ?? 'Stato sconosciuto'} (${hex(value)})`;
  if (code === 'wifi_status') return WIFI_STATUS[value] ?? `Stato sconosciuto (${hex(value)})`;
  if (code === 'cloud_status') return `Valore ${value}`;
  if (code.startsWith('alarm_')) {
    if (value === 0) return 'Nessun allarme';
    const bits: number[] = [];
    for (let b = 0; b < 16; b++) if (value & (1 << b)) bits.push(b);
    return `Bit attivi: ${bits.join(', ')} (${hex(value)})`;
  }
  return String(value);
}

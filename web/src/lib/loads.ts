/**
 * Icona e colore dei carichi misurati (sottocontatori), riconosciuti dal codice della metrica.
 * Il colore segue la posizione del contatore in meta.consumers (ordine di devices.yaml), così
 * ogni carico ha lo stesso colore in tutte le viste.
 */
import type { IconName } from '../components/Icon.svelte';

// L'ordine conta: "fridge_dishwasher" contiene "wash", quindi frigo prima di lavatrice.
const RULES: Array<[RegExp, IconName]> = [
  [/other|altro/i, 'more'],
  [/fridge|frigo|lavastov|dish/i, 'fridge'],
  [/wash|lavat|dry|asciug/i, 'washer'],
  [/heat ?pump|heatpump|pdc|pompa/i, 'heatpump'],
  [/boiler|acs|scaldabagno/i, 'flame'],
  [/forno|oven/i, 'oven'],
  [/induz|induction|cook|piano/i, 'cooktop'],
  [/light|luci|lamp/i, 'bulb'],
];

export function loadIcon(key: string): IconName {
  return RULES.find(([re]) => re.test(key))?.[1] ?? 'plug';
}

/**
 * Otto slot categoriali, prima i quattro che non coincidono con FV/casa/rete/batteria.
 * Ordine verificato con il validatore (coppie adiacenti, chiaro e scuro).
 */
export const LOAD_COLORS = ['--c-load-1', '--c-load-2', '--c-load-3', '--c-load-4', '--c-house', '--c-grid', '--c-battery', '--c-pv'];
/** Consumo non misurato ("altro"): grigio neutro. */
export const OTHER_COLOR = '--ink-2';

export function consumerColor(index: number): string {
  return index >= 0 && index < LOAD_COLORS.length ? LOAD_COLORS[index]! : OTHER_COLOR;
}

/** `key` di potenza (es. em.washer_power) → colore del contatore corrispondente (em.washer_energy). */
export function loadColor(key: string, consumers: Array<{ key: string }>): string {
  const base = key.replace(/_power$/, '');
  return consumerColor(consumers.findIndex((c) => c.key.replace(/_energy$/, '') === base));
}

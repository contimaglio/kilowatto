/**
 * Icona e colore dei carichi misurati (sottocontatori), riconosciuti dal codice della metrica.
 * Il colore segue la posizione del contatore in meta.consumers, come nella vista Consumi.
 */
import type { IconName } from '../components/Icon.svelte';

const RULES: Array<[RegExp, IconName]> = [
  [/wash|lavat|dry|asciug/i, 'washer'],
  [/heat ?pump|heatpump|pdc|pompa/i, 'heatpump'],
  [/boiler|acs|scaldabagno/i, 'flame'],
  [/induz|induction|cook|piano|forno|oven/i, 'cooktop'],
];

export function loadIcon(key: string): IconName {
  return RULES.find(([re]) => re.test(key))?.[1] ?? 'plug';
}

const LOAD_COLORS = ['--c-load-1', '--c-load-2'];

/** `key` di potenza (es. em.washer_power) → colore del contatore corrispondente (em.washer_energy). */
export function loadColor(key: string, consumers: Array<{ key: string }>): string {
  const base = key.replace(/_power$/, '');
  const i = consumers.findIndex((c) => c.key.replace(/_energy$/, '') === base);
  return i >= 0 ? (LOAD_COLORS[i] ?? '--c-load-3') : '--c-load-3';
}

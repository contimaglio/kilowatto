/** Grafico di dettaglio aperto toccando un dato (card o riga dell'ambiente). */
import type { IconName } from '../components/Icon.svelte';

export interface DrillMetric {
  key: string;
  /** Colore della serie (variabile CSS); se manca si usa quello dell'entità. */
  color?: string;
}

export interface DrillTarget {
  title: string;
  icon?: IconName;
  /** Colore del badge dell'icona. */
  color?: string;
  /** Una o più metriche: si disegna un grafico per unità di misura. */
  metrics: DrillMetric[];
  /** Linea di soglia (es. prelievo massimo dalla rete, valore negativo). */
  threshold?: { value: number; label: string } | null;
}

export const drill = $state<{ target: DrillTarget | null }>({ target: null });

export function openDrill(target: DrillTarget): void {
  drill.target = target;
}

export function closeDrill(): void {
  drill.target = null;
}

<script lang="ts">
  /** Navigazione tra periodi: ‹ etichetta › + "oggi". */
  import { isoDate, shiftDate } from '../lib/format';

  interface Props {
    date: string;
    unit: 'day' | 'month' | 'year';
    label: string;
    onchange: (d: string) => void;
  }
  let { date, unit, label, onchange }: Props = $props();
  const today = isoDate(Date.now());
  const isCurrent = $derived(
    unit === 'day' ? date >= today : unit === 'month' ? date.slice(0, 7) >= today.slice(0, 7) : date.slice(0, 4) >= today.slice(0, 4),
  );
</script>

<div class="nav">
  <button class="btn" aria-label="Periodo precedente" onclick={() => onchange(shiftDate(date, unit, -1))}>‹</button>
  <span class="label">{label}</span>
  <button class="btn" aria-label="Periodo successivo" disabled={isCurrent} onclick={() => onchange(shiftDate(date, unit, 1))}>›</button>
  {#if !isCurrent}
    <button class="btn" onclick={() => onchange(today)}>Oggi</button>
  {/if}
</div>

<style>
  .nav {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .label {
    min-width: 9em;
    text-align: center;
    font-weight: 600;
    text-transform: capitalize;
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>

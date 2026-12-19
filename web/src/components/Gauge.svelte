<script lang="ts">
  import Icon, { type IconName } from './Icon.svelte';

  interface Props {
    label: string;
    /** Valore già nell'unità della scala (es. kW o %); null = nessun dato. */
    value: number | null;
    max: number;
    /** Testo del valore al centro dell'arco. */
    display: string;
    /** Etichetta dell'estremo destro della scala (es. "3,5 kW"). */
    maxLabel: string;
    /** Colore di identità (variabile CSS). */
    color: string;
    icon?: IconName;
    sub?: string;
    /** Stato: tinge l'arco con il colore di stato e mostra il badge con il testo. */
    status?: { level: 'warning' | 'critical'; text: string } | null;
    /** Tacca di riferimento sulla scala, come frazione 0..1. */
    mark?: number;
    onclick?: () => void;
  }
  let { label, value, max, display, maxLabel, color, icon, sub = '', status = null, mark, onclick }: Props = $props();

  // Semicerchio da 180° a 0°, centro (60, 60), raggio 48.
  const R = 48;
  const CX = 60;
  const CY = 60;
  const ARC = `M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`;
  const frac = $derived(value === null ? 0 : Math.min(1, Math.max(0, value / max)));
  const tone = $derived(status ? `var(--${status.level})` : `var(${color})`);
  function polar(f: number, r: number): [number, number] {
    const a = Math.PI * (1 - f);
    return [CX + r * Math.cos(a), CY - r * Math.sin(a)];
  }
  const markLine = $derived(mark === undefined ? null : [polar(mark, R - 8), polar(mark, R + 8)]);
  const ICON = { warning: '!', critical: '✕' } as const;
</script>

<button type="button" class="card gauge" style:--tone={tone} {onclick} aria-label={`${label}: ${display}${sub ? `, ${sub}` : ''}`}>
  <div class="head">
    <span class="label">{label}</span>
    {#if icon}<span class="badge-icon"><Icon name={icon} size={16} /></span>{/if}
  </div>
  <svg viewBox="0 0 120 68" aria-hidden="true">
    <path d={ARC} class="track" pathLength="100" />
    {#if value !== null && frac > 0}
      <path d={ARC} class="fill" pathLength="100" stroke-dasharray={`${frac * 100} 100`} />
    {/if}
    {#if markLine}
      <line x1={markLine[0][0]} y1={markLine[0][1]} x2={markLine[1][0]} y2={markLine[1][1]} class="mark" />
    {/if}
    <text x={CX} y={CY + 1} class="value" text-anchor="middle">{display}</text>
  </svg>
  <div class="ends muted"><span>0</span><span>{maxLabel}</span></div>
  {#if status}
    <div class="status small"><span class="badge">{ICON[status.level]}</span>{status.text}</div>
  {:else if sub}
    <div class="muted small sub">{sub}</div>
  {/if}
</button>

<style>
  .gauge {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 2px;
    padding: 12px 14px 12px;
    font: inherit;
    color: inherit;
    text-align: left;
    border: 0;
    width: 100%;
    cursor: pointer;
    min-width: 0;
    transition: transform 0.15s ease, box-shadow 0.15s ease;
  }
  .gauge:hover {
    transform: translateY(-1px);
  }
  .gauge:focus-visible {
    outline: 2px solid var(--c-house);
    outline-offset: 2px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }
  .label {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .badge-icon {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 9px;
    flex: none;
    color: var(--tone);
    background: color-mix(in srgb, var(--tone) 14%, transparent);
  }
  svg {
    display: block;
    width: 100%;
    max-width: 190px;
    margin: 4px auto 0;
    overflow: visible;
  }
  .track,
  .fill {
    fill: none;
    stroke-width: 10;
    stroke-linecap: round;
  }
  .track {
    stroke: var(--wash);
    stroke: color-mix(in srgb, var(--ink) 9%, transparent);
  }
  .fill {
    stroke: var(--tone);
    transition: stroke-dasharray 0.6s ease;
  }
  .mark {
    stroke: var(--ink-2);
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .value {
    fill: var(--ink);
    font-size: 16px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .ends {
    display: flex;
    justify-content: space-between;
    width: 100%;
    max-width: 190px;
    margin: 0 auto;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .sub,
  .status {
    text-align: center;
    margin-top: 2px;
  }
  .status {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-weight: 600;
  }
  .badge {
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    font-size: 10px;
    background: var(--tone);
    color: #0b0b0b;
    flex: none;
  }
  @media (max-width: 520px) {
    .gauge {
      padding: 10px 8px;
    }
    .head {
      justify-content: center;
    }
    .badge-icon {
      display: none;
    }
    .label {
      font-size: 12px;
    }
    .sub,
    .status {
      font-size: 11px;
    }
  }
</style>

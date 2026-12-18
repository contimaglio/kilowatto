<script lang="ts">
  import Icon, { type IconName } from './Icon.svelte';

  interface Props {
    label: string;
    value: string;
    sub?: string;
    /** Colore di identità dell'entità (variabile CSS): tinge il badge dell'icona. */
    color?: string;
    icon?: IconName;
    status?: { level: 'good' | 'warning' | 'serious' | 'critical'; text: string } | null;
  }
  let { label, value, sub = '', color, icon, status = null }: Props = $props();
  const ICON = { good: '✓', warning: '!', serious: '!', critical: '✕' } as const;
</script>

<div class="card tile" style:--tone={color ? `var(${color})` : 'var(--ink-2)'}>
  <div class="head">
    <div class="label">{label}</div>
    {#if icon}
      <span class="badge-icon" class:neutral={!color}><Icon name={icon} size={18} /></span>
    {:else if color}
      <span class="mark"></span>
    {/if}
  </div>
  <div class="value">{value}</div>
  {#if sub}<div class="muted small sub">{sub}</div>{/if}
  {#if status}
    <div class="status small">
      <span class="badge" style:background={`var(--${status.level})`}>{ICON[status.level]}</span>{status.text}
    </div>
  {/if}
</div>

<style>
  .tile {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    min-height: 32px;
  }
  .label {
    font-size: 0.82rem;
    color: var(--ink-2);
    font-weight: 500;
    padding-top: 2px;
  }
  .badge-icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 10px;
    color: var(--tone);
    background: color-mix(in srgb, var(--tone) 14%, transparent);
    flex: none;
  }
  .badge-icon.neutral {
    background: var(--wash);
  }
  .mark {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--tone);
    margin-top: 6px;
    flex: none;
  }
  .value {
    font-size: 1.6rem;
    font-weight: 650;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }
  .sub {
    margin-top: 2px;
  }
  .status {
    margin-top: 4px;
  }
  .badge {
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    color: #0b0b0b;
    font-size: 10px;
    font-weight: 700;
    margin-right: 4px;
  }
</style>

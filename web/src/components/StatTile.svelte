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
    /** Tocco sulla card (es. apre il grafico della metrica). */
    onclick?: () => void;
    /** In alternativa a onclick: la card è un link. */
    href?: string;
  }
  let { label, value, sub = '', color, icon, status = null, onclick, href }: Props = $props();
  const ICON = { good: '✓', warning: '!', serious: '!', critical: '✕' } as const;
</script>

{#snippet content()}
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
{/snippet}

{#if href}
  <a class="card tile action" style:--tone={color ? `var(${color})` : 'var(--ink-2)'} {href}>{@render content()}</a>
{:else if onclick}
  <button type="button" class="card tile action" style:--tone={color ? `var(${color})` : 'var(--ink-2)'} {onclick}>{@render content()}</button>
{:else}
  <div class="card tile" style:--tone={color ? `var(${color})` : 'var(--ink-2)'}>{@render content()}</div>
{/if}

<style>
  .tile {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .action {
    font: inherit;
    color: inherit;
    text-align: left;
    text-decoration: none;
    border: 0;
    width: 100%;
    cursor: pointer;
    transition:
      transform 0.15s ease,
      box-shadow 0.15s ease;
  }
  .action:hover {
    transform: translateY(-1px);
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--tone) 45%, var(--ring)),
      var(--shadow);
  }
  .action:active {
    transform: translateY(0);
  }
  .action:focus-visible {
    outline: 2px solid var(--tone);
    outline-offset: 2px;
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

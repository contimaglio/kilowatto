<script lang="ts">
  interface Props {
    label: string;
    value: string;
    sub?: string;
    /** Colore di identità dell'entità (variabile CSS), mostrato come piccolo segno accanto all'etichetta. */
    color?: string;
    status?: { level: 'good' | 'warning' | 'serious' | 'critical'; text: string } | null;
  }
  let { label, value, sub = '', color, status = null }: Props = $props();
  const ICON = { good: '✓', warning: '!', serious: '!', critical: '✕' } as const;
</script>

<div class="card tile">
  <div class="label muted">
    {#if color}<span class="mark" style:background={`var(${color})`}></span>{/if}
    {label}
  </div>
  <div class="value">{value}</div>
  {#if sub}<div class="muted small">{sub}</div>{/if}
  {#if status}
    <div class="status small">
      <span class="badge" style:background={`var(--${status.level})`}>{ICON[status.level]}</span>{status.text}
    </div>
  {/if}
</div>

<style>
  .tile {
    padding: 12px 14px;
  }
  .label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.85rem;
  }
  .mark {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    flex: none;
  }
  .value {
    font-size: 1.5rem;
    font-weight: 600;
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
  }
</style>

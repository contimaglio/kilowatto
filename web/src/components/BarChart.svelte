<script lang="ts">
  /**
   * Barre per categorie (ore, giorni, mesi) in SVG: raggruppate o impilate.
   * Barre sottili con estremità arrotondate (4px), 2px di spazio tra i riempimenti,
   * tooltip per categoria, legenda, vista tabella.
   */
  import { axisLabel, niceTicks, type BarSeries } from '../lib/chart';
  import { fmtValue } from '../lib/format';

  interface Props {
    title: string;
    subtitle?: string;
    categories: Array<{ t: number; label: string; long?: string }>;
    series: BarSeries[];
    unit: string | null;
    mode?: 'grouped' | 'stacked';
    height?: number;
    loading?: boolean;
  }

  let { title, subtitle = '', categories, series, unit, mode = 'grouped', height = 220, loading = false }: Props = $props();

  let width = $state(0);
  let hover = $state<number | null>(null);
  let showTable = $state(false);

  const PAD = { left: 56, right: 8, top: 8, bottom: 24 };
  const plotW = $derived(Math.max(0, width - PAD.left - PAD.right));
  const plotH = $derived(height - PAD.top - PAD.bottom);

  const maxVal = $derived.by(() => {
    let m = 0;
    categories.forEach((_c, i) => {
      if (mode === 'stacked') m = Math.max(m, series.reduce((s, ser) => s + Math.max(0, ser.values[i] ?? 0), 0));
      else for (const ser of series) m = Math.max(m, ser.values[i] ?? 0);
    });
    return m;
  });
  const ticks = $derived(niceTicks(0, maxVal || 1));
  const top = $derived(ticks[ticks.length - 1] ?? 1);
  const yPos = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const band = $derived(categories.length ? plotW / categories.length : 0);
  const hasData = $derived(series.some((s) => s.values.some((v) => v !== null && v !== 0)));
  const labelEvery = $derived(Math.max(1, Math.ceil(categories.length / Math.max(1, Math.floor(plotW / 44)))));

  /** Rettangolo con angoli superiori arrotondati (estremità del dato). */
  function barPath(x: number, y: number, w: number, h: number, rounded: boolean): string {
    if (h <= 0 || w <= 0) return '';
    const r = rounded ? Math.min(4, w / 2, h) : 0;
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  interface Bar {
    d: string;
    color: string;
  }

  const bars = $derived.by(() => {
    const out: Bar[] = [];
    const inner = Math.min(band * 0.7, mode === 'grouped' ? 18 * series.length + 2 * (series.length - 1) : 28);
    categories.forEach((_c, i) => {
      const x0 = PAD.left + i * band + (band - inner) / 2;
      if (mode === 'grouped') {
        const w = (inner - 2 * (series.length - 1)) / series.length;
        series.forEach((s, k) => {
          const v = s.values[i];
          if (v === null || v === undefined || v <= 0) return;
          const y = yPos(v);
          out.push({ d: barPath(x0 + k * (w + 2), y, w, PAD.top + plotH - y, true), color: s.color });
        });
      } else {
        let acc = 0;
        const segs = series.map((s) => Math.max(0, s.values[i] ?? 0));
        const lastIdx = segs.reduce((li, v, k) => (v > 0 ? k : li), -1);
        segs.forEach((v, k) => {
          if (v <= 0) return;
          const yTop = yPos(acc + v);
          const yBot = yPos(acc);
          const gap = acc > 0 ? 2 : 0; // spazio di superficie tra i segmenti
          out.push({ d: barPath(x0, yTop, inner, yBot - yTop - gap, k === lastIdx), color: series[k]!.color });
          acc += v;
        });
      }
    });
    return out;
  });

  const tooltipLeft = $derived(hover === null ? 0 : PAD.left + (hover + 0.5) * band);
</script>

<section class="card" class:loading>
  <div class="card-head">
    <div>
      <h2>{title}</h2>
      {#if subtitle}<div class="muted small">{subtitle}</div>{/if}
    </div>
    <button class="btn small" aria-pressed={showTable} onclick={() => (showTable = !showTable)}>Tabella</button>
  </div>
  {#if series.length > 1}
    <ul class="legend">
      {#each series as s (s.label)}
        <li><span class="lkey" style:background={`var(${s.color})`}></span>{s.label}</li>
      {/each}
    </ul>
  {/if}
  <div class="wrap" bind:clientWidth={width} style:height={`${height}px`}>
    {#if !hasData}
      <div class="empty muted" style:height={`${height}px`}>Nessun dato nel periodo</div>
    {:else if width > 0}
      <svg {width} {height} role="img" aria-label={title}>
        {#each ticks as tk (tk)}
          <line x1={PAD.left} x2={PAD.left + plotW} y1={yPos(tk)} y2={yPos(tk)} stroke={tk === 0 ? 'var(--axis)' : 'var(--grid)'} stroke-width="1" />
          <text x={PAD.left - 6} y={yPos(tk)} dy="0.32em" text-anchor="end" class="tick">{axisLabel(tk, unit)}</text>
        {/each}
        {#if hover !== null}
          <rect x={PAD.left + hover * band} y={PAD.top} width={band} height={plotH} fill="var(--wash)" />
        {/if}
        {#each bars as b, i (i)}
          <path d={b.d} fill={`var(${b.color})`} />
        {/each}
        {#each categories as c, i (c.t)}
          {#if i % labelEvery === 0}
            <text x={PAD.left + (i + 0.5) * band} y={height - 6} text-anchor="middle" class="tick">{c.label}</text>
          {/if}
          <rect
            role="presentation"
            x={PAD.left + i * band}
            y={PAD.top}
            width={band}
            height={plotH}
            fill="transparent"
            onpointerenter={() => (hover = i)}
            onpointerleave={() => (hover = null)}
          />
        {/each}
      </svg>
      {#if hover !== null}
        {@const c = categories[hover]!}
        <div class="u-tooltip" style:left={`${Math.min(Math.max(0, tooltipLeft - 60), width - 160)}px`} style:top="0px">
          <div class="muted">{c.long ?? c.label}</div>
          {#each series as s (s.label)}
            <div class="row"><span class="key" style:background={`var(${s.color})`}></span><strong>{fmtValue(s.values[hover], unit)}</strong><span class="muted">{s.label}</span></div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
  {#if showTable && hasData}
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Periodo</th>{#each series as s (s.label)}<th>{s.label}</th>{/each}</tr></thead>
        <tbody>
          {#each categories as c, i (c.t)}
            <tr><td>{c.long ?? c.label}</td>{#each series as s (s.label)}<td>{fmtValue(s.values[i], unit)}</td>{/each}</tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  .wrap {
    position: relative;
    width: 100%;
  }
  svg {
    display: block;
    overflow: visible;
  }
  .tick {
    fill: var(--ink-2);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .empty {
    display: grid;
    place-items: center;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    list-style: none;
    padding: 0;
    margin: 0 0 6px;
    font-size: 0.85rem;
    color: var(--ink-2);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .lkey {
    width: 10px;
    height: 10px;
    border-radius: 2px;
  }
  .table-wrap {
    max-height: 280px;
    overflow: auto;
    margin-top: 8px;
  }
</style>

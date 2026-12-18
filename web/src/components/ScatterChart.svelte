<script lang="ts">
  /** Dispersione (correlazioni): marker da 8px con anello di superficie, hover sul punto più vicino. */
  import { axisLabel, niceTicks } from '../lib/chart';
  import { fmtValue } from '../lib/format';

  interface Point {
    x: number;
    y: number;
    label: string;
  }

  interface Props {
    title: string;
    subtitle?: string;
    points: Point[];
    xLabel: string;
    xUnit: string | null;
    yLabel: string;
    yUnit: string | null;
    color: string;
    height?: number;
  }

  let { title, subtitle = '', points, xLabel, xUnit, yLabel, yUnit, color, height = 240 }: Props = $props();
  let width = $state(0);
  let hover = $state<number | null>(null);
  let showTable = $state(false);
  const PAD = { left: 56, right: 12, top: 8, bottom: 40 };
  const plotW = $derived(Math.max(0, width - PAD.left - PAD.right));
  const plotH = $derived(height - PAD.top - PAD.bottom);

  const xt = $derived(niceTicks(Math.min(0, ...points.map((p) => p.x)), Math.max(1, ...points.map((p) => p.x))));
  const yt = $derived(niceTicks(0, Math.max(0.1, ...points.map((p) => p.y))));
  const xMin = $derived(xt[0] ?? 0);
  const xMax = $derived(xt[xt.length - 1] ?? 1);
  const yMax = $derived(yt[yt.length - 1] ?? 1);
  const px = (v: number) => PAD.left + ((v - xMin) / (xMax - xMin || 1)) * plotW;
  const py = (v: number) => PAD.top + plotH - (v / (yMax || 1)) * plotH;

  function onMove(e: PointerEvent) {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let best: number | null = null;
    let bestD = 24 * 24; // area di aggancio di 24px
    points.forEach((p, i) => {
      const d = (px(p.x) - mx) ** 2 + (py(p.y) - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    hover = best;
  }
</script>

<section class="card">
  <div class="card-head">
    <div>
      <h2>{title}</h2>
      {#if subtitle}<div class="muted small">{subtitle}</div>{/if}
    </div>
    <button class="btn small" aria-pressed={showTable} onclick={() => (showTable = !showTable)}>Tabella</button>
  </div>
  <div class="wrap" bind:clientWidth={width} style:height={`${height}px`}>
    {#if points.length === 0}
      <div class="empty muted" style:height={`${height}px`}>Nessun dato nel periodo</div>
    {:else if width > 0}
      <svg {width} {height} role="img" aria-label={title} onpointermove={onMove} onpointerleave={() => (hover = null)}>
        {#each yt as tk (tk)}
          <line x1={PAD.left} x2={PAD.left + plotW} y1={py(tk)} y2={py(tk)} stroke={tk === 0 ? 'var(--axis)' : 'var(--grid)'} />
          <text x={PAD.left - 6} y={py(tk)} dy="0.32em" text-anchor="end" class="tick">{axisLabel(tk, yUnit)}</text>
        {/each}
        {#each xt as tk (tk)}
          <text x={px(tk)} y={PAD.top + plotH + 16} text-anchor="middle" class="tick">{axisLabel(tk, xUnit)}</text>
        {/each}
        <text x={PAD.left + plotW / 2} y={height - 4} text-anchor="middle" class="tick">{xLabel}</text>
        {#each points as p, i (i)}
          <circle cx={px(p.x)} cy={py(p.y)} r={hover === i ? 6 : 4} fill={`var(${color})`} stroke="var(--surface)" stroke-width="2" />
        {/each}
      </svg>
      {#if hover !== null}
        {@const p = points[hover]!}
        <div class="u-tooltip" style:left={`${Math.min(px(p.x) + 10, width - 170)}px`} style:top={`${Math.max(0, py(p.y) - 50)}px`}>
          <div class="muted">{p.label}</div>
          <div><strong>{fmtValue(p.y, yUnit)}</strong> <span class="muted">{yLabel}</span></div>
          <div><strong>{fmtValue(p.x, xUnit)}</strong> <span class="muted">{xLabel}</span></div>
        </div>
      {/if}
    {/if}
  </div>
  {#if showTable && points.length}
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Giorno</th><th>{xLabel}</th><th>{yLabel}</th></tr></thead>
        <tbody>
          {#each points as p, i (i)}<tr><td>{p.label}</td><td>{fmtValue(p.x, xUnit)}</td><td>{fmtValue(p.y, yUnit)}</td></tr>{/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  .wrap {
    position: relative;
  }
  svg {
    display: block;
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
  .table-wrap {
    max-height: 280px;
    overflow: auto;
    margin-top: 8px;
  }
</style>

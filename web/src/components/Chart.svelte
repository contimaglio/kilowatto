<script lang="ts">
  /**
   * Grafico temporale (linee/aree) basato su uPlot. Un solo asse y.
   * Crosshair + tooltip con tutte le serie, legenda, vista tabella.
   * Zoom: trascinando in orizzontale si restringe l'asse X, in verticale l'asse Y (mai insieme);
   * doppio clic o "Azzera zoom" per tornare alla vista intera.
   */
  import uPlot from 'uplot';
  import 'uplot/dist/uPlot.min.css';
  import { onDestroy, untrack } from 'svelte';
  import { IT_NAMES, X_VALUES, axisLabel, bridgeAlignmentGaps, cssVar, stack, withAlpha, type LineSeries } from '../lib/chart';
  import { TZ, fmtDateTime, fmtValue } from '../lib/format';
  import { theme } from '../lib/theme.svelte';

  interface Props {
    title: string;
    subtitle?: string;
    x: number[];
    series: LineSeries[];
    unit: string | null;
    height?: number;
    stacked?: boolean;
    threshold?: { value: number; label: string } | null;
    yMin?: number;
    yMax?: number;
    loading?: boolean;
    xFormat?: (t: number) => string;
  }

  let {
    title,
    subtitle = '',
    x,
    series,
    unit,
    height = 220,
    stacked = false,
    threshold = null,
    yMin,
    yMax,
    loading = false,
    xFormat = fmtDateTime,
  }: Props = $props();

  let container: HTMLDivElement | undefined = $state();
  let width = $state(0);
  let showTable = $state(false);
  let plot: uPlot | null = null;
  onDestroy(() => plot?.destroy());

  // --- Zoom ---
  // Fuori da uPlot, così sopravvive alle ricostruzioni del grafico (aggiornamenti dei dati, tema).
  type Range = [number, number];
  let zoomX: Range | null = null; // secondi (scala x di uPlot)
  let zoomY: Range | null = null;
  let zoomed = $state(false);
  let zoomDomain: { from: number; to: number; unit: string | null } | null = null;

  function resetZoom(): void {
    zoomX = zoomY = null;
    zoomed = false;
  }

  /**
   * Lo zoom resta se i nuovi dati coprono più o meno lo stesso intervallo (aggiornamenti, finestre
   * che scorrono); si azzera se cambiano periodo o unità, perché la vista zoomata non avrebbe più senso.
   */
  function keepZoomFor(from: number, to: number): void {
    const d = zoomDomain;
    zoomDomain = { from, to, unit };
    if (!d || (!zoomX && !zoomY)) return;
    const span = to - from;
    const oldSpan = d.to - d.from;
    const sameSpan = oldSpan > 0 && Math.abs(span - oldSpan) / oldSpan < 0.2;
    // finestra che scorre: i due intervalli si sovrappongono per più di metà; giorno diverso: no
    const sameWindow = Math.min(to, d.to) - Math.max(from, d.from) > oldSpan / 2;
    const zoomVisible = !zoomX || (zoomX[1] > from && zoomX[0] < to);
    if (d.unit !== unit || !sameSpan || !sameWindow || !zoomVisible) resetZoom();
  }

  function zoomPlugin(): uPlot.Plugin {
    return {
      hooks: {
        setSelect: (u) => {
          const { left, top, width, height } = u.select;
          if (width <= 0 || height <= 0) return;
          // uPlot estende la selezione a tutta l'altezza per lo zoom X e a tutta la larghezza per lo zoom Y.
          const fullHeight = height >= u.over.clientHeight - 1;
          const fullWidth = width >= u.over.clientWidth - 1;
          if (fullHeight && !fullWidth) {
            zoomX = [u.posToVal(left, 'x'), u.posToVal(left + width, 'x')];
            u.setScale('x', { min: zoomX[0], max: zoomX[1] });
          } else if (fullWidth && !fullHeight) {
            zoomY = [u.posToVal(top + height, 'y'), u.posToVal(top, 'y')];
            u.setScale('y', { min: zoomY[0], max: zoomY[1] });
          }
          zoomed = zoomX !== null || zoomY !== null;
          u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
        },
      },
    };
  }

  function unzoom(): void {
    resetZoom();
    if (!plot) return;
    const xs = plot.data[0];
    if (xs.length) plot.setScale('x', { min: xs[0]!, max: xs[xs.length - 1]! });
  }

  const hasData = $derived(x.length > 0 && series.some((s) => s.values.some((v) => v !== null)));

  function tooltipPlugin(): uPlot.Plugin {
    let tt: HTMLDivElement;
    return {
      hooks: {
        init: (u) => {
          tt = document.createElement('div');
          tt.className = 'u-tooltip';
          tt.style.display = 'none';
          u.over.appendChild(tt);
          u.over.addEventListener('mouseleave', () => (tt.style.display = 'none'));
        },
        setCursor: (u) => {
          const idx = u.cursor.idx;
          if (idx === null || idx === undefined || u.cursor.left === undefined || u.cursor.left < 0) {
            tt.style.display = 'none';
            return;
          }
          tt.replaceChildren();
          const head = document.createElement('div');
          head.className = 'muted';
          head.textContent = xFormat(x[idx]!);
          tt.appendChild(head);
          series.forEach((s) => {
            const row = document.createElement('div');
            row.className = 'row';
            const key = document.createElement('span');
            key.className = 'key';
            key.style.background = cssVar(s.color);
            const val = document.createElement('strong');
            val.textContent = fmtValue(s.values[idx], unit);
            const name = document.createElement('span');
            name.className = 'muted';
            name.textContent = s.label;
            row.append(key, val, name);
            tt.appendChild(row);
          });
          tt.style.display = 'block';
          const w = tt.offsetWidth;
          const left = u.cursor.left + 14 + w > u.over.clientWidth ? u.cursor.left - w - 14 : u.cursor.left + 14;
          tt.style.left = `${Math.max(0, left)}px`;
          tt.style.top = `${Math.max(0, (u.cursor.top ?? 0) - 20)}px`;
        },
      },
    };
  }

  function thresholdPlugin(): uPlot.Plugin {
    return {
      hooks: {
        draw: (u) => {
          if (!threshold) return;
          const y = u.valToPos(threshold.value, 'y', true);
          if (y < u.bbox.top || y > u.bbox.top + u.bbox.height) return;
          const ctx = u.ctx;
          ctx.save();
          ctx.strokeStyle = cssVar('--critical');
          ctx.lineWidth = 1 * devicePixelRatio;
          ctx.setLineDash([4 * devicePixelRatio, 4 * devicePixelRatio]);
          ctx.beginPath();
          ctx.moveTo(u.bbox.left, y);
          ctx.lineTo(u.bbox.left + u.bbox.width, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = cssVar('--ink-2');
          ctx.font = `${11 * devicePixelRatio}px system-ui, sans-serif`;
          ctx.textAlign = 'right';
          ctx.fillText(threshold.label, u.bbox.left + u.bbox.width - 4, y - 4 * devicePixelRatio);
          ctx.restore();
        },
      },
    };
  }

  function build(): void {
    plot?.destroy();
    plot = null;
    if (!container || width === 0 || !hasData) return;
    const ink2 = cssVar('--ink-2');
    const grid = cssVar('--grid');
    const axis = cssVar('--axis');
    const values = stacked ? stack(series.map((s) => s.values)) : series.map((s) => bridgeAlignmentGaps(x, s.values));
    const opts: uPlot.Options = {
      width,
      height,
      tzDate: (ts) => uPlot.tzDate(new Date(ts * 1000), TZ),
      fmtDate: (tpl) => uPlot.fmtDate(tpl, IT_NAMES),
      legend: { show: false },
      cursor: {
        points: { size: 8, width: 2 },
        // x e y attivi con `uni` infinito: uPlot sceglie una sola direzione, quella prevalente.
        // dist: sotto 8 px non è un trascinamento (un clic resta un clic).
        drag: { x: true, y: true, uni: Infinity, dist: 8, setScale: false },
        bind: {
          dblclick: () => () => {
            unzoom();
            return null;
          },
        },
      },
      scales: {
        x: { time: true },
        y: {
          range: (_u, min, max) => {
            if (zoomY) return zoomY;
            const lo = yMin !== undefined ? Math.min(yMin, min) : min;
            const hi = yMax !== undefined ? yMax : Math.max(max, threshold ? threshold.value * 1.05 : max);
            const pad = (hi - lo) * 0.05 || 1;
            return [yMin !== undefined ? lo : lo - pad, yMax !== undefined ? hi : hi + pad];
          },
        },
      },
      axes: [
        { stroke: ink2, grid: { stroke: grid, width: 1 }, ticks: { stroke: axis, width: 1, size: 4 }, values: X_VALUES },
        {
          stroke: ink2,
          grid: { stroke: grid, width: 1 },
          ticks: { show: false },
          size: 56,
          values: (_u, splits) => splits.map((v) => axisLabel(v, unit)),
        },
      ],
      series: [
        {},
        ...series.map((s, i) => {
          const color = cssVar(s.color);
          return {
            label: s.label,
            stroke: color,
            width: 2,
            spanGaps: false,
            points: { show: false },
            ...(s.step ? { paths: uPlot.paths.stepped!({ align: 1 }) } : {}),
            ...(s.dots ? { paths: () => null, points: { show: true, size: 6, width: 0, fill: color, stroke: color } } : {}),
            ...(stacked ? { fill: withAlpha(color, 0.35) } : s.fill ? { fill: withAlpha(color, 0.12) } : {}),
            value: (_u: uPlot, _v: number | null, _si: number, idx: number | null) => fmtValue(idx === null ? null : series[i]!.values[idx], unit),
          } satisfies uPlot.Series;
        }),
      ],
      bands: stacked ? series.slice(1).map((_s, i) => ({ series: [i + 2, i + 1] as [number, number] })) : [],
      plugins: [tooltipPlugin(), thresholdPlugin(), zoomPlugin()],
    };
    const xs = x.map((t) => t / 1000);
    keepZoomFor(xs[0]!, xs[xs.length - 1]!);
    const data = [xs, ...values] as uPlot.AlignedData;
    plot = new uPlot(opts, data, container);
    if (zoomX) plot.setScale('x', { min: zoomX[0], max: zoomX[1] });
  }

  // La larghezza conta solo per passare da 0 a >0: i ridimensionamenti passano da setSize.
  const ready = $derived(width > 0);
  $effect(() => {
    // dipendenze esplicite; build() non deve tracciare `width`
    void [x, series, unit, stacked, threshold, height, theme.version, ready, hasData, container];
    untrack(build);
  });

  $effect(() => {
    if (plot && width > 0) plot.setSize({ width, height });
  });
</script>

<section class="card" class:loading>
  <div class="card-head">
    <div>
      <h2>{title}</h2>
      {#if subtitle}<div class="muted small">{subtitle}</div>{/if}
    </div>
    <div class="actions">
      {#if zoomed}
        <button class="btn small" onclick={unzoom} title="Anche con doppio clic sul grafico">Azzera zoom</button>
      {/if}
      <button class="btn small" aria-pressed={showTable} onclick={() => (showTable = !showTable)}>Tabella</button>
    </div>
  </div>
  {#if series.length > 1}
    <ul class="legend">
      {#each series as s (s.label)}
        <li><span class="lkey" class:rect={stacked} style:background={`var(${s.color})`}></span>{s.label}</li>
      {/each}
    </ul>
  {/if}
  <div class="plot" bind:this={container} bind:clientWidth={width} style:min-height={`${height}px`}>
    {#if !hasData}
      <div class="empty muted" style:height={`${height}px`}>Nessun dato nel periodo</div>
    {/if}
  </div>
  {#if showTable && hasData}
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr><th>Ora</th>{#each series as s (s.label)}<th>{s.label}</th>{/each}</tr>
        </thead>
        <tbody>
          {#each x as t, i (t)}
            <tr><td>{xFormat(t)}</td>{#each series as s (s.label)}<td>{fmtValue(s.values[i], unit)}</td>{/each}</tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  .plot {
    position: relative;
    width: 100%;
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
    width: 14px;
    height: 2px;
    border-radius: 1px;
  }
  .lkey.rect {
    height: 10px;
    width: 10px;
    border-radius: 2px;
  }
  .table-wrap {
    max-height: 280px;
    overflow: auto;
    margin-top: 8px;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
  :global(.u-over) {
    cursor: crosshair;
  }
  :global(.u-select) {
    background: color-mix(in srgb, var(--ink) 12%, transparent);
  }
</style>

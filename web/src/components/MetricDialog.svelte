<script lang="ts">
  /**
   * Finestra con il grafico della metrica toccata. Intervallo a scelta, un grafico per unità
   * di misura (mai due assi y), riepilogo min / media / max (o totale per la pioggia).
   */
  import { onDestroy, untrack } from 'svelte';
  import Chart from './Chart.svelte';
  import Icon from './Icon.svelte';
  import { api, type Series, type SeriesResponse } from '../lib/api';
  import { align, entityColors, type LineSeries } from '../lib/chart';
  import { closeDrill, drill } from '../lib/drill.svelte';
  import { app } from '../lib/live.svelte';
  import { fmtDateTime, fmtValue } from '../lib/format';

  const RANGES = [
    { id: '6h', label: '6 ore', ms: 6 * 3600_000 },
    { id: '24h', label: '24 ore', ms: 86_400_000 },
    { id: '7d', label: '7 giorni', ms: 7 * 86_400_000 },
    { id: '30d', label: '30 giorni', ms: 30 * 86_400_000 },
    { id: '1y', label: '1 anno', ms: 365 * 86_400_000 },
  ];
  const STEP_LABEL: Record<string, string> = { raw: 'dati grezzi', '5m': 'medie su 5 minuti', '1h': 'medie orarie', '1d': 'medie giornaliere' };

  let dialog: HTMLDialogElement | undefined = $state();
  let range = $state('24h');
  let res = $state<SeriesResponse | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let reqId = 0;

  const target = $derived(drill.target);

  async function load(): Promise<void> {
    const t = drill.target;
    if (!t) return;
    const id = ++reqId;
    loading = true;
    try {
      const ms = RANGES.find((r) => r.id === range)!.ms;
      const to = Date.now();
      const out = await api.series(
        t.metrics.map((m) => m.key),
        to - ms,
        to,
      );
      if (id !== reqId) return;
      res = out;
      error = null;
    } catch (err) {
      if (id === reqId) error = (err as Error).message;
    } finally {
      if (id === reqId) loading = false;
    }
  }

  // Apertura / chiusura: dati azzerati e intervallo di default a ogni nuova metrica.
  $effect(() => {
    const open = target !== null;
    const el = dialog;
    untrack(() => {
      if (open) {
        res = null;
        error = null;
        range = '24h';
        if (el && !el.open) el.showModal();
        void load();
      } else if (el?.open) {
        el.close();
      }
    });
  });

  // Aggiornamento automatico negli intervalli brevi.
  const timer = setInterval(() => {
    if (drill.target && (range === '6h' || range === '24h')) void load();
  }, 60_000);
  onDestroy(() => clearInterval(timer));

  function pick(id: string): void {
    range = id;
    void load();
  }

  const driverOf = (key: string) => {
    const dev = app.meta?.metrics.find((m) => m.key === key)?.device;
    return app.meta?.devices.find((d) => d.code === dev)?.driver;
  };

  interface Stat {
    label: string;
    value: string;
  }
  function stats(s: Series): Stat[] {
    const pts = s.points;
    if (pts.length === 0) return [];
    if (s.agg === 'sum') return [{ label: 'Totale', value: fmtValue(pts.reduce((a, p) => a + p[1], 0), s.unit) }];
    if (s.agg === 'circular') return [];
    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    for (const p of pts) {
      lo = Math.min(lo, p.length === 4 ? p[2] : p[1]);
      hi = Math.max(hi, p.length === 4 ? p[3] : p[1]);
      sum += p[1];
    }
    return [
      { label: 'Minimo', value: fmtValue(lo, s.unit) },
      { label: 'Media', value: fmtValue(sum / pts.length, s.unit) },
      { label: 'Massimo', value: fmtValue(hi, s.unit) },
    ];
  }

  /** Un grafico per unità di misura. */
  const charts = $derived.by(() => {
    if (!res || !target) return [];
    const groups = new Map<string, Series[]>();
    for (const s of res.series) groups.set(s.unit ?? '', [...(groups.get(s.unit ?? '') ?? []), s]);
    const fallback = entityColors(res.series.map((s) => s.key));
    return [...groups.entries()].map(([unit, list]) => {
      const al = align(list);
      const series: LineSeries[] = list.map((s, i) => {
        const pos = res!.series.indexOf(s);
        const circular = s.agg === 'circular';
        return {
          label: s.name,
          color: target.metrics.find((m) => m.key === s.key)?.color ?? fallback[pos]!,
          values: al.values[i]!,
          fill: !circular && list.length === 1,
          step: res!.step === 'raw' && driverOf(s.key) === 'shelly-gen1-ht',
          dots: circular,
        };
      });
      const circular = list.every((s) => s.agg === 'circular');
      const allPositive = list.every((s) => s.points.every((p) => p[1] >= 0));
      return {
        id: unit,
        title: list.map((s) => s.name).join(', '),
        unit: unit || null,
        x: al.x,
        series,
        yMin: circular || (allPositive && unit !== '°C') ? 0 : undefined,
        yMax: circular ? 360 : undefined,
        stats: list.length === 1 ? stats(list[0]!) : [],
      };
    });
  });

  function onBackdrop(e: MouseEvent): void {
    if (e.target === dialog) closeDrill();
  }
</script>

<dialog bind:this={dialog} onclose={closeDrill} onclick={onBackdrop} aria-labelledby="drill-title">
  {#if target}
    <div class="body">
      <div class="head">
        {#if target.icon}
          <span class="badge-icon" style:--tone={target.color ? `var(${target.color})` : 'var(--ink-2)'} class:neutral={!target.color}>
            <Icon name={target.icon} size={20} />
          </span>
        {/if}
        <div class="titles">
          <h2 id="drill-title">{target.title}</h2>
          <div class="muted small">{res ? STEP_LABEL[res.step] : ' '}</div>
        </div>
        <button class="close" aria-label="Chiudi" onclick={closeDrill}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>

      <div class="toolbar">
        {#each RANGES as r (r.id)}
          <button class="btn small" aria-pressed={range === r.id} onclick={() => pick(r.id)}>{r.label}</button>
        {/each}
      </div>

      {#if error}
        <p class="muted">Errore: {error}</p>
      {:else if !res}
        <p class="muted">Caricamento…</p>
      {:else}
        {#each charts as c (c.id)}
          {#if c.stats.length}
            <div class="stats">
              {#each c.stats as st (st.label)}
                <div class="stat"><span class="muted small">{st.label}</span><strong>{st.value}</strong></div>
              {/each}
            </div>
          {/if}
          <Chart
            title={c.title}
            x={c.x}
            series={c.series}
            unit={c.unit}
            yMin={c.yMin}
            yMax={c.yMax}
            threshold={c.unit === 'W' ? (target.threshold ?? null) : null}
            {loading}
            xFormat={fmtDateTime}
            height={260}
          />
        {/each}
      {/if}
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(920px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    padding: 0;
    border: 0;
    border-radius: calc(var(--radius) + 4px);
    background: var(--page);
    color: var(--ink);
    box-shadow:
      0 0 0 1px var(--ring),
      0 24px 64px -16px rgba(0, 0, 0, 0.45);
    overflow: auto;
  }
  dialog::backdrop {
    background: rgba(10, 12, 16, 0.45);
    backdrop-filter: blur(3px);
  }
  dialog[open] {
    animation: pop 0.16s ease-out;
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translateY(8px) scale(0.985);
    }
  }
  .body {
    display: grid;
    gap: 12px;
    padding: 18px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .titles {
    flex: 1;
    min-width: 0;
  }
  .titles h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .badge-icon {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 12px;
    color: var(--tone);
    background: color-mix(in srgb, var(--tone) 14%, transparent);
    flex: none;
  }
  .badge-icon.neutral {
    background: var(--wash);
  }
  .close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 10px;
    background: var(--wash);
    color: var(--ink-2);
    cursor: pointer;
    flex: none;
  }
  .close:hover {
    color: var(--ink);
  }
  .close path {
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    fill: none;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 8px;
  }
  .stat {
    display: grid;
    gap: 2px;
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--ring);
  }
  .stat strong {
    font-size: 1.15rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
</style>

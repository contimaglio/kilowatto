<script lang="ts">
  /** Storico libero: scelta delle metriche e dell'intervallo, un grafico per unità di misura. */
  import Chart from '../components/Chart.svelte';
  import { api, type MetricMeta, type Series } from '../lib/api';
  import { align } from '../lib/chart';
  import { app } from '../lib/live.svelte';
  import { fmtDateTime } from '../lib/format';

  const COLORS = ['--c-house', '--c-grid', '--c-battery', '--c-pv', '--c-load-1', '--c-load-2', '--c-load-3'];
  /** Il colore segue l'entità (FV, casa, batteria, rete), non la posizione nella lista. */
  const ENTITY: Array<[RegExp, string]> = [
    [/\.(pv_power|ac_power|daily_yield|total_yield)$/, '--c-pv'],
    [/\.(house_power|other_power)$/, '--c-house'],
    [/\.(battery_\w+|soc)$/, '--c-battery'],
    [/\.(grid_power|grid_export_total|grid_import_total)$/, '--c-grid'],
  ];
  function colorsFor(keys: string[]): string[] {
    const fixed = keys.map((k) => ENTITY.find(([re]) => re.test(k))?.[1]);
    const free = COLORS.filter((c) => !fixed.includes(c));
    let n = 0;
    return fixed.map((c) => c ?? free[n++ % free.length]!);
  }
  const PRESETS = [
    { id: '6h', label: '6 ore', ms: 6 * 3600_000 },
    { id: '24h', label: '24 ore', ms: 86_400_000 },
    { id: '7d', label: '7 giorni', ms: 7 * 86_400_000 },
    { id: '30d', label: '30 giorni', ms: 30 * 86_400_000 },
    { id: '1y', label: '1 anno', ms: 365 * 86_400_000 },
  ];

  let preset = $state('24h');
  let customFrom = $state('');
  let customTo = $state('');
  let selected = $state<string[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let result = $state<{ step: string; series: Series[] } | null>(null);

  const metrics = $derived((app.meta?.metrics ?? []).filter((m) => m.kind !== 'state'));
  const byDevice = $derived.by(() => {
    const groups = new Map<string, MetricMeta[]>();
    for (const m of metrics) groups.set(m.device, [...(groups.get(m.device) ?? []), m]);
    return [...groups.entries()].map(([code, list]) => ({
      code,
      name: app.meta?.devices.find((d) => d.code === code)?.name ?? (code === 'derived' ? 'Metriche calcolate' : code),
      list,
    }));
  });

  $effect(() => {
    if (selected.length === 0 && app.meta?.inverter) selected = [`${app.meta.inverter}.house_power`, `${app.meta.inverter}.pv_power`];
  });

  function range(): { from: number; to: number } {
    if (preset === 'custom' && customFrom && customTo) return { from: Date.parse(customFrom), to: Date.parse(customTo) };
    const ms = PRESETS.find((p) => p.id === preset)?.ms ?? 86_400_000;
    const to = Date.now();
    return { from: to - ms, to };
  }

  async function load() {
    if (selected.length === 0) {
      result = null;
      return;
    }
    loading = true;
    try {
      const { from, to } = range();
      result = await api.series(selected, from, to);
      error = null;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void [selected, preset, customFrom, customTo];
    void load();
  });

  /** Un grafico per unità di misura (mai due assi y sullo stesso grafico). */
  const charts = $derived.by(() => {
    if (!result) return [];
    const groups = new Map<string, Series[]>();
    for (const s of result.series) groups.set(s.unit ?? '', [...(groups.get(s.unit ?? '') ?? []), s]);
    return [...groups.entries()].map(([unit, list]) => {
      const al = align(list);
      return {
        unit: unit || null,
        x: al.x,
        series: (() => {
          const colors = colorsFor(list.map((s) => s.key));
          return list.map((s, i) => ({ label: s.name, color: colors[i]!, values: al.values[i]! }));
        })(),
        title: list.map((s) => s.name).join(', '),
      };
    });
  });

  function toggle(key: string, on: boolean) {
    selected = on ? [...selected, key] : selected.filter((k) => k !== key);
  }
  const stepLabel: Record<string, string> = { raw: 'dati grezzi', '5m': 'medie su 5 minuti', '1h': 'medie orarie', '1d': 'medie giornaliere' };
</script>

<div class="toolbar">
  {#each PRESETS as p (p.id)}
    <button class="btn" aria-pressed={preset === p.id} onclick={() => (preset = p.id)}>{p.label}</button>
  {/each}
  <button class="btn" aria-pressed={preset === 'custom'} onclick={() => (preset = 'custom')}>Personalizzato</button>
  {#if preset === 'custom'}
    <label class="small">Da <input type="datetime-local" bind:value={customFrom} /></label>
    <label class="small">A <input type="datetime-local" bind:value={customTo} /></label>
  {/if}
  {#if result}<span class="muted small">{stepLabel[result.step] ?? result.step}</span>{/if}
  {#if error}<span class="muted small">Errore: {error}</span>{/if}
</div>

<div class="layout">
  <aside class="card picker">
    <h2>Metriche</h2>
    {#each byDevice as g (g.code)}
      <fieldset>
        <legend class="muted small">{g.name}</legend>
        {#each g.list as m (m.key)}
          <label class="small">
            <input
              type="checkbox"
              checked={selected.includes(m.key)}
              disabled={!selected.includes(m.key) && selected.filter((k) => metrics.find((x) => x.key === k)?.unit === m.unit).length >= COLORS.length}
              onchange={(e) => toggle(m.key, (e.currentTarget as HTMLInputElement).checked)}
            />
            {m.name}{m.unit ? ` (${m.unit})` : ''}
          </label>
        {/each}
      </fieldset>
    {/each}
  </aside>
  <div class="grid">
    {#each charts as c (c.unit)}
      <Chart title={c.title} x={c.x} series={c.series} unit={c.unit} {loading} xFormat={fmtDateTime} height={260} />
    {:else}
      <p class="muted">Seleziona una o più metriche.</p>
    {/each}
  </div>
</div>

<style>
  .layout {
    display: grid;
    gap: 12px;
  }
  @media (min-width: 900px) {
    .layout {
      grid-template-columns: 280px minmax(0, 1fr);
      align-items: start;
    }
  }
  .picker {
    max-height: 70vh;
    overflow: auto;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 10px 0 0;
    display: grid;
    gap: 4px;
  }
  label {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  input[type='datetime-local'] {
    background: var(--surface);
    border: 1px solid var(--ring);
    border-radius: 6px;
    padding: 4px 6px;
  }
</style>

<script lang="ts">
  import Chart from '../components/Chart.svelte';
  import ScatterChart from '../components/ScatterChart.svelte';
  import ThermostatCard from '../components/ThermostatCard.svelte';
  import { api } from '../lib/api';
  import { align } from '../lib/chart';
  import { app, findKey } from '../lib/live.svelte';
  import { fmtDateTime, fmtDay, isoDate, shiftDate } from '../lib/format';

  const RANGES = [
    { id: '24h', label: '24 ore', ms: 86_400_000 },
    { id: '7d', label: '7 giorni', ms: 7 * 86_400_000 },
    { id: '30d', label: '30 giorni', ms: 30 * 86_400_000 },
  ];
  let range = $state('24h');
  let loading = $state(false);
  let x = $state<number[]>([]);
  let v = $state<Record<string, (number | null)[]>>({});
  let hdd = $state<Array<{ x: number; y: number; label: string }>>([]);

  const FLOOR_COLORS = ['--c-load-1', '--c-load-3'];
  const floors = $derived(
    (app.meta?.devices ?? [])
      .filter((d) => d.driver === 'vimar-thermostat')
      .map((d, i) => ({ ...d, key: `${d.code}.temperature`, color: FLOOR_COLORS[i % FLOOR_COLORS.length]! })),
  );

  const keys = $derived({
    inT: findKey('shelly-gen1-ht', 'temperature'),
    inH: findKey('shelly-gen1-ht', 'humidity'),
    outT: findKey('toscana-cfr', 'outdoor_temp'),
    outH: findKey('toscana-cfr', 'outdoor_humidity'),
    rad: findKey('toscana-cfr', 'solar_radiation'),
    rain: findKey('toscana-cfr', 'rain'),
    wind: findKey('toscana-cfr', 'wind_speed'),
  });

  async function load(r: string) {
    if (!app.meta) return;
    loading = true;
    try {
      const ms = RANGES.find((x) => x.id === r)!.ms;
      const to = Date.now();
      const list = [...Object.values(keys).filter((k): k is string => !!k), ...floors.map((f) => f.key)];
      // 24 h: dati grezzi (H&T sparso → grafico a gradini); oltre: aggregati
      const res = await api.series(list, to - ms, to, r === '24h' ? 'raw' : r === '7d' ? '1h' : '1h');
      const al = align(res.series);
      x = al.x;
      v = Object.fromEntries(res.series.map((s, i) => [s.key, al.values[i]!]));
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void load(range);
  });

  /** Gradi giorno (base 18 °C) e consumo giornaliero della pompa di calore, ultimi 60 giorni. */
  async function loadHdd() {
    const hp = app.meta?.consumers.find((c) => c.key.includes('heatpump')) ?? app.meta?.consumers[0];
    if (!hp || !keys.outT) return;
    const today = isoDate(Date.now());
    const [k1, k2] = await Promise.all([api.kpi('month', shiftDate(today, 'month', -1)), api.kpi('month', today)]);
    const days = [...k1.series, ...k2.series];
    const temps = await api.series([keys.outT], Date.parse(k1.from), Date.now(), '1d');
    const tByDay = new Map((temps.series[0]?.points ?? []).map((p) => [p[0], p[1]]));
    hdd = days
      .map((d) => {
        const t = tByDay.get(d.t);
        const kwh = d.consumers[hp.key];
        return t === undefined || kwh === null || kwh === undefined ? null : { x: Math.max(0, 18 - t), y: kwh, label: fmtDay(d.t + 12 * 3600_000) };
      })
      .filter((p): p is { x: number; y: number; label: string } => p !== null);
  }
  $effect(() => {
    if (app.meta) void loadHdd();
  });

  const col = (k: string | undefined) => (k ? (v[k] ?? []) : []);
  const sparse = $derived(range === '24h');
</script>

<div class="toolbar">
  {#each RANGES as r (r.id)}
    <button class="btn" aria-pressed={range === r.id} onclick={() => (range = r.id)}>{r.label}</button>
  {/each}
</div>

{#if floors.length}
  <div class="grid two floors">
    {#each floors as f (f.code)}
      <ThermostatCard code={f.code} name={f.name} color={f.color} />
    {/each}
  </div>
{/if}

<div class="grid two">
  <Chart
    title="Temperatura"
    {x}
    {loading}
    unit="°C"
    xFormat={fmtDateTime}
    series={[
      { label: 'Camera da letto', color: '--c-house', values: col(keys.inT), step: sparse },
      ...floors.map((f) => ({ label: f.name, color: f.color, values: col(f.key) })),
      { label: 'Esterno', color: '--c-grid', values: col(keys.outT) },
    ]}
  />
  <Chart
    title="Umidità relativa"
    {x}
    {loading}
    unit="%"
    xFormat={fmtDateTime}
    series={[
      { label: 'Camera da letto', color: '--c-house', values: col(keys.inH), step: sparse },
      { label: 'Esterno', color: '--c-grid', values: col(keys.outH) },
    ]}
  />
  <ScatterChart
    title="Pompa di calore e freddo"
    subtitle="Consumo giornaliero rispetto ai gradi giorno (base 18 °C), ultimi due mesi"
    points={hdd}
    xLabel="Gradi giorno"
    xUnit="°"
    yLabel="Consumo pompa di calore"
    yUnit="kWh"
    color="--c-load-1"
  />
  <Chart
    title="Radiazione solare"
    subtitle="Stazione Regione Toscana"
    {x}
    {loading}
    unit="W/m²"
    yMin={0}
    xFormat={fmtDateTime}
    series={[{ label: 'Radiazione', color: '--c-pv', values: col(keys.rad), fill: true }]}
  />
  <Chart
    title="Pioggia"
    {x}
    {loading}
    unit="mm"
    yMin={0}
    xFormat={fmtDateTime}
    series={[{ label: 'Pioggia', color: '--c-house', values: col(keys.rain), fill: true }]}
  />
  <Chart
    title="Vento"
    {x}
    {loading}
    unit="m/s"
    yMin={0}
    xFormat={fmtDateTime}
    series={[{ label: 'Velocità', color: '--c-battery', values: col(keys.wind) }]}
  />
</div>

<style>
  .floors {
    margin-bottom: 12px;
  }
</style>

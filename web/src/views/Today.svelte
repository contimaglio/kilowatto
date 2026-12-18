<script lang="ts">
  import Chart from '../components/Chart.svelte';
  import BarChart from '../components/BarChart.svelte';
  import DateNav from '../components/DateNav.svelte';
  import StatTile from '../components/StatTile.svelte';
  import { api, type KpiResponse } from '../lib/api';
  import { align } from '../lib/chart';
  import { app, inv } from '../lib/live.svelte';
  import { fmtDate, fmtEnergy, fmtPct, fmtTime, isoDate } from '../lib/format';

  let date = $state(isoDate(Date.now()));
  let loading = $state(false);
  let error = $state<string | null>(null);
  let x = $state<number[]>([]);
  let v = $state<Record<string, (number | null)[]>>({});
  let kpi = $state<KpiResponse | null>(null);

  async function load(d: string) {
    if (!app.meta) return;
    loading = true;
    try {
      kpi = await api.kpi('day', d);
      const from = Date.parse(kpi.from);
      const to = Math.min(Date.parse(kpi.to), Date.now());
      const keys = ['pv_power', 'house_power', 'battery_power', 'grid_power', 'soc'].map(inv);
      const res = await api.series(keys, from, Math.max(to, from + 60_000), '5m');
      const al = align(res.series);
      x = al.x;
      v = Object.fromEntries(res.series.map((s, i) => [s.key.split('.')[1]!, al.values[i]!]));
      error = null;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void load(date);
  });

  const col = (k: string) => v[k] ?? [];
  // Copertura dei consumi: da FV diretto, da batteria, da rete
  const coverage = $derived.by(() => {
    const house = col('house_power');
    const bat = col('battery_power');
    const grid = col('grid_power');
    const fromGrid = grid.map((g) => (g === null ? null : Math.max(0, -g)));
    const fromBat = bat.map((b) => (b === null ? null : Math.max(0, -b)));
    const fromPv = house.map((h, i) => (h === null ? null : Math.max(0, h - (fromGrid[i] ?? 0) - (fromBat[i] ?? 0))));
    return { fromPv, fromBat, fromGrid };
  });
  // Destinazione della produzione: casa, batteria, rete
  const destination = $derived.by(() => {
    const bat = col('battery_power');
    const grid = col('grid_power');
    return {
      toHouse: coverage.fromPv,
      toBattery: bat.map((b) => (b === null ? null : Math.max(0, b))),
      toGrid: grid.map((g) => (g === null ? null : Math.max(0, g))),
    };
  });

  const hourly = $derived(kpi?.series ?? []);
</script>

<div class="toolbar">
  <DateNav {date} unit="day" label={fmtDate(Date.parse(`${date}T12:00:00Z`))} onchange={(d) => (date = d)} />
  {#if error}<span class="muted small">Errore: {error}</span>{/if}
</div>

<div class="tiles" class:loading>
  <StatTile label="Prodotto" color="--c-pv" icon="solarPanel" value={fmtEnergy(kpi?.totals.production)} />
  <StatTile label="Consumato" color="--c-house" icon="house" value={fmtEnergy(kpi?.totals.consumption)} />
  <StatTile label="Immesso" color="--c-grid" icon="arrowUp" value={fmtEnergy(kpi?.totals.exported)} />
  <StatTile label="Prelevato" color="--c-grid" icon="arrowDown" value={fmtEnergy(kpi?.totals.imported)} />
  <StatTile label="Caricato in batteria" color="--c-battery" icon="batteryIn" value={fmtEnergy(kpi?.totals.charged)} />
  <StatTile label="Scaricato dalla batteria" color="--c-battery" icon="batteryOut" value={fmtEnergy(kpi?.totals.discharged)} />
  <StatTile label="Autoconsumo" icon="loop" value={fmtPct(kpi?.totals.selfConsumptionPct)} sub="produzione usata in casa" />
  <StatTile label="Autosufficienza" icon="leaf" value={fmtPct(kpi?.totals.selfSufficiencyPct)} sub="consumo coperto senza rete" />
</div>

<div class="grid two charts">
  <Chart
    title="Produzione e consumo"
    subtitle="Media su 5 minuti"
    {x}
    {loading}
    unit="W"
    xFormat={fmtTime}
    series={[
      { label: 'Produzione FV', color: '--c-pv', values: col('pv_power'), fill: true },
      { label: 'Consumo casa', color: '--c-house', values: col('house_power') },
    ]}
  />
  <Chart
    title="Da dove arriva l'energia consumata"
    subtitle="Consumo della casa diviso per fonte"
    {x}
    {loading}
    unit="W"
    stacked
    xFormat={fmtTime}
    series={[
      { label: 'Fotovoltaico', color: '--c-pv', values: coverage.fromPv },
      { label: 'Batteria', color: '--c-battery', values: coverage.fromBat },
      { label: 'Rete', color: '--c-grid', values: coverage.fromGrid },
    ]}
  />
  <Chart
    title="Dove va la produzione"
    subtitle="Autoconsumo, carica della batteria, immissione"
    {x}
    {loading}
    unit="W"
    stacked
    xFormat={fmtTime}
    series={[
      { label: 'Casa', color: '--c-house', values: destination.toHouse },
      { label: 'Batteria', color: '--c-battery', values: destination.toBattery },
      { label: 'Rete', color: '--c-grid', values: destination.toGrid },
    ]}
  />
  <Chart
    title="Stato di carica della batteria"
    {x}
    {loading}
    unit="%"
    yMin={0}
    yMax={100}
    xFormat={fmtTime}
    series={[{ label: 'SOC', color: '--c-battery', values: col('soc') }]}
  />
  <BarChart
    title="Energia per ora"
    {loading}
    unit="kWh"
    categories={hourly.map((r) => ({ t: r.t, label: fmtTime(r.t).slice(0, 2), long: `${fmtTime(r.t)}–${fmtTime(r.t + 3600_000)}` }))}
    series={[
      { label: 'Prodotto', color: '--c-pv', values: hourly.map((r) => r.kpi.production) },
      { label: 'Consumato', color: '--c-house', values: hourly.map((r) => r.kpi.consumption) },
    ]}
  />
</div>

<style>
  .charts {
    margin-top: 12px;
  }
</style>

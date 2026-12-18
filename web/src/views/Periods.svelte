<script lang="ts">
  import BarChart from '../components/BarChart.svelte';
  import DateNav from '../components/DateNav.svelte';
  import StatTile from '../components/StatTile.svelte';
  import { api, type Kpi, type KpiResponse } from '../lib/api';
  import { fmtDay, fmtEnergy, fmtMonth, fmtMonthShort, fmtNum, fmtPct, isoDate, shiftDate } from '../lib/format';

  let period = $state<'month' | 'year'>('month');
  let date = $state(isoDate(Date.now()));
  let loading = $state(false);
  let error = $state<string | null>(null);
  let cur = $state<KpiResponse | null>(null);
  let prev = $state<KpiResponse | null>(null);

  async function load(p: 'month' | 'year', d: string) {
    loading = true;
    try {
      [cur, prev] = await Promise.all([api.kpi(p, d), api.kpi(p, shiftDate(d, 'year', -1))]);
      error = null;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void load(period, date);
  });

  const label = $derived(period === 'month' ? fmtMonth(Date.parse(`${date.slice(0, 7)}-15T12:00:00Z`)) : date.slice(0, 4));
  const rows = $derived(cur?.series ?? []);
  const cats = $derived(
    rows.map((r) =>
      period === 'month'
        ? { t: r.t, label: String(new Date(r.t + 12 * 3600_000).getUTCDate()), long: fmtDay(r.t + 12 * 3600_000) }
        : { t: r.t, label: fmtMonthShort(r.t + 15 * 86_400_000), long: fmtMonth(r.t + 15 * 86_400_000) },
    ),
  );

  /** Confronto con lo stesso periodo dell'anno precedente. */
  function vsPrev(k: keyof Kpi, unit: 'kWh' | '%'): string {
    const a = cur?.totals[k];
    const b = prev?.totals[k];
    if (a === null || a === undefined || b === null || b === undefined || b === 0) return '';
    if (unit === '%') return `${a - b >= 0 ? '+' : ''}${fmtNum(a - b, 0)} punti rispetto all'anno prima`;
    const pct = ((a - b) / b) * 100;
    return `${pct >= 0 ? '+' : ''}${fmtNum(pct, 0)} % rispetto all'anno prima`;
  }
</script>

<div class="toolbar">
  <button class="btn" aria-pressed={period === 'month'} onclick={() => (period = 'month')}>Mese</button>
  <button class="btn" aria-pressed={period === 'year'} onclick={() => (period = 'year')}>Anno</button>
  <DateNav {date} unit={period} {label} onchange={(d) => (date = d)} />
  {#if error}<span class="muted small">Errore: {error}</span>{/if}
</div>

<div class="tiles" class:loading>
  <StatTile label="Prodotto" color="--c-pv" icon="solarPanel" value={fmtEnergy(cur?.totals.production)} sub={vsPrev('production', 'kWh')} />
  <StatTile label="Consumato" color="--c-house" icon="house" value={fmtEnergy(cur?.totals.consumption)} sub={vsPrev('consumption', 'kWh')} />
  <StatTile label="Immesso" color="--c-grid" icon="arrowUp" value={fmtEnergy(cur?.totals.exported)} sub={vsPrev('exported', 'kWh')} />
  <StatTile label="Prelevato" color="--c-grid" icon="arrowDown" value={fmtEnergy(cur?.totals.imported)} sub={vsPrev('imported', 'kWh')} />
  <StatTile label="Autoconsumo" icon="loop" value={fmtPct(cur?.totals.selfConsumptionPct)} sub={vsPrev('selfConsumptionPct', '%')} />
  <StatTile label="Autosufficienza" icon="leaf" value={fmtPct(cur?.totals.selfSufficiencyPct)} sub={vsPrev('selfSufficiencyPct', '%')} />
  <StatTile label="Cicli batteria" color="--c-battery" icon="battery" value={fmtNum(cur?.totals.cycles, 1)} sub="energia scaricata / capacità" />
</div>

<div class="grid two charts">
  <BarChart
    title="Produzione e consumo"
    {loading}
    unit="kWh"
    categories={cats}
    series={[
      { label: 'Prodotto', color: '--c-pv', values: rows.map((r) => r.kpi.production) },
      { label: 'Consumato', color: '--c-house', values: rows.map((r) => r.kpi.consumption) },
    ]}
  />
  <BarChart
    title="Scambio con la rete"
    {loading}
    unit="kWh"
    categories={cats}
    series={[
      { label: 'Prelevato', color: '--c-grid', values: rows.map((r) => r.kpi.imported) },
      { label: 'Immesso', color: '--c-pv', values: rows.map((r) => r.kpi.exported) },
    ]}
  />
  <BarChart
    title="Autosufficienza"
    subtitle="Quota del consumo coperta da fotovoltaico e batteria"
    {loading}
    unit="%"
    categories={cats}
    series={[{ label: 'Autosufficienza', color: '--c-house', values: rows.map((r) => r.kpi.selfSufficiencyPct) }]}
  />
  <BarChart
    title="Batteria"
    {loading}
    unit="kWh"
    categories={cats}
    series={[
      { label: 'Caricato', color: '--c-battery', values: rows.map((r) => r.kpi.charged) },
      { label: 'Scaricato', color: '--c-house', values: rows.map((r) => r.kpi.discharged) },
    ]}
  />
</div>

<style>
  .charts {
    margin-top: 12px;
  }
</style>

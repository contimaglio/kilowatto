<script lang="ts">
  import BarChart from '../components/BarChart.svelte';
  import DateNav from '../components/DateNav.svelte';
  import EnergySankey from '../components/EnergySankey.svelte';
  import { api, type KpiResponse } from '../lib/api';
  import { app, inv } from '../lib/live.svelte';
  import { OTHER_COLOR, consumerColor } from '../lib/loads';
  import { fmtDate, fmtDay, fmtEnergy, fmtMonth, fmtMonthShort, fmtNum, fmtTime, isoDate, TZ } from '../lib/format';

  type P = 'day' | 'month' | 'year';
  let period = $state<P>('month');
  let date = $state(isoDate(Date.now()));
  let loading = $state(false);
  let kpi = $state<KpiResponse | null>(null);
  let profile = $state<(number | null)[]>([]);

  const consumers = $derived(app.meta?.consumers ?? []);

  async function load(p: P, d: string) {
    loading = true;
    try {
      kpi = await api.kpi(p, d);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void load(period, date);
  });

  // Profilo orario medio degli ultimi 30 giorni (consumo della casa)
  async function loadProfile() {
    if (!app.meta?.inverter) return;
    const to = Date.now();
    const res = await api.series([inv('house_power')], to - 30 * 86_400_000, to, '1h');
    const sums = new Array(24).fill(0);
    const counts = new Array(24).fill(0);
    const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });
    for (const p of res.series[0]?.points ?? []) {
      const h = Number(hourOf.format(p[0]));
      sums[h] += p[1];
      counts[h]++;
    }
    profile = sums.map((s, h) => (counts[h] ? s / counts[h] : null));
  }
  $effect(() => {
    if (app.meta) void loadProfile();
  });

  /** Ripartizione: carichi misurati + "altro" = consumo totale − carichi. */
  const breakdown = $derived.by(() => {
    const total = kpi?.totals.consumption ?? null;
    const items = consumers.map((c, i) => ({ name: c.name, color: consumerColor(i), kwh: kpi?.totals.consumers[c.key] ?? null }));
    const measured = items.reduce((s, it) => s + (it.kwh ?? 0), 0);
    if (total !== null) items.push({ name: 'Non misurato', color: OTHER_COLOR, kwh: Math.max(0, total - measured) });
    return { total, items: items.sort((a, b) => (b.kwh ?? 0) - (a.kwh ?? 0)) };
  });

  const rows = $derived(kpi?.series ?? []);
  const cats = $derived(
    rows.map((r) =>
      period === 'day'
        ? { t: r.t, label: fmtTime(r.t).slice(0, 2), long: fmtTime(r.t) }
        : period === 'month'
          ? { t: r.t, label: String(new Date(r.t + 12 * 3600_000).getUTCDate()), long: fmtDay(r.t + 12 * 3600_000) }
          : { t: r.t, label: fmtMonthShort(r.t + 15 * 86_400_000), long: fmtMonth(r.t + 15 * 86_400_000) },
    ),
  );
  const stackSeries = $derived([
    ...consumers.map((c, i) => ({ label: c.name, color: consumerColor(i), values: rows.map((r) => r.consumers[c.key] ?? null) })),
    {
      label: 'Non misurato',
      color: OTHER_COLOR,
      values: rows.map((r) => {
        const tot = r.kpi.consumption;
        if (tot === null) return null;
        const m = consumers.reduce((s, c) => s + (r.consumers[c.key] ?? 0), 0);
        return Math.max(0, tot - m);
      }),
    },
  ]);
  const label = $derived(
    period === 'day' ? fmtDate(Date.parse(`${date}T12:00:00Z`)) : period === 'month' ? fmtMonth(Date.parse(`${date.slice(0, 7)}-15T12:00:00Z`)) : date.slice(0, 4),
  );
</script>

<div class="toolbar">
  <button class="btn" aria-pressed={period === 'day'} onclick={() => (period = 'day')}>Giorno</button>
  <button class="btn" aria-pressed={period === 'month'} onclick={() => (period = 'month')}>Mese</button>
  <button class="btn" aria-pressed={period === 'year'} onclick={() => (period = 'year')}>Anno</button>
  <DateNav {date} unit={period} {label} onchange={(d) => (date = d)} />
</div>

<div class="sankey">
  <EnergySankey totals={kpi?.totals ?? null} {consumers} {loading} subtitle={`Da dove arriva l'energia e dove va · ${label}`} />
</div>

<div class="grid two">
  <section class="card" class:loading>
    <div class="card-head">
      <h2>Ripartizione dei consumi</h2>
      <span class="muted small">totale {fmtEnergy(breakdown.total)}</span>
    </div>
    {#if breakdown.total === null}
      <p class="muted">Nessun dato nel periodo</p>
    {:else}
      <ul class="bars">
        {#each breakdown.items as it (it.name)}
          {@const share = breakdown.total ? ((it.kwh ?? 0) / breakdown.total) * 100 : 0}
          <li>
            <div class="row">
              <span>{it.name}</span>
              <span><strong>{fmtEnergy(it.kwh)}</strong> <span class="muted">{fmtNum(share, 0)} %</span></span>
            </div>
            <div class="track"><div class="fill" style:width={`${Math.min(100, share)}%`} style:background={`var(${it.color})`}></div></div>
          </li>
        {/each}
      </ul>
      <p class="muted small">"Non misurato" è la differenza tra il consumo totale della casa e i carichi misurati dai sottocontatori.</p>
    {/if}
  </section>

  <BarChart title="Consumi per periodo" {loading} unit="kWh" mode="stacked" categories={cats} series={stackSeries} />

  <BarChart
    title="Profilo orario medio"
    subtitle="Consumo medio della casa per ora del giorno, ultimi 30 giorni"
    unit="W"
    categories={profile.map((_v, h) => ({ t: h, label: String(h), long: `${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00` }))}
    series={[{ label: 'Consumo medio', color: '--c-house', values: profile }]}
  />
</div>

<style>
  .sankey {
    margin-bottom: 12px;
  }
  .bars {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 12px;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }
  .track {
    height: 8px;
    background: var(--wash);
    border-radius: 4px;
    overflow: hidden;
  }
  .fill {
    height: 100%;
    border-radius: 4px;
  }
</style>

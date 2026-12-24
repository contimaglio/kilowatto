<script lang="ts">
  import Chart from '../components/Chart.svelte';
  import BarChart from '../components/BarChart.svelte';
  import DateNav from '../components/DateNav.svelte';
  import { api, type EventRow } from '../lib/api';
  import { align } from '../lib/chart';
  import { app, findKey, inv } from '../lib/live.svelte';
  import { fmtDate, fmtDateTime, fmtDay, fmtNum, fmtTime, isoDate } from '../lib/format';

  let date = $state(isoDate(Date.now()));
  let loading = $state(false);
  let x = $state<number[]>([]);
  let v = $state<Record<string, (number | null)[]>>({});
  let events = $state<EventRow[]>([]);
  let perf = $state<Array<{ t: number; ratio: number | null; kwh: number | null; rad: number | null }>>([]);

  async function load(d: string) {
    if (!app.meta) return;
    loading = true;
    try {
      const from = Date.parse(`${d}T00:00:00Z`) - 3600_000 * 2;
      const kpiDay = await api.kpi('day', d);
      const f = Date.parse(kpiDay.from);
      const t = Math.max(Math.min(Date.parse(kpiDay.to), Date.now()), f + 60_000);
      const keys = ['pv1_power', 'pv2_power', 'string_deviation', 'inverter_temp', 'battery_temp', 'wifi_signal', 'pv_power'].map(inv);
      const res = await api.series(keys, f, t, '5m');
      const al = align(res.series);
      x = al.x;
      v = Object.fromEntries(res.series.map((s, i) => [s.key.split('.')[1]!, al.values[i]!]));
      events = await api.events(from - 30 * 86_400_000, Date.now());
      await loadPerf(d);
    } finally {
      loading = false;
    }
  }

  /** Rendimento giornaliero del mese: kWh prodotti / kWh/m² di radiazione della stazione. */
  async function loadPerf(d: string) {
    const radKey = findKey('toscana-cfr', 'solar_radiation');
    const kpi = await api.kpi('month', d);
    let radByDay = new Map<number, number>();
    if (radKey) {
      const res = await api.series([radKey], Date.parse(kpi.from), Date.parse(kpi.to), '1d');
      // media W/m² × 24 h / 1000 = kWh/m²
      radByDay = new Map((res.series[0]?.points ?? []).map((p) => [p[0], (p[1] * 24) / 1000]));
    }
    perf = kpi.series.map((r) => {
      const rad = radByDay.get(r.t) ?? null;
      const kwh = r.kpi.production;
      return { t: r.t, kwh, rad, ratio: kwh !== null && rad !== null && rad > 0.2 ? kwh / rad : null };
    });
  }

  $effect(() => {
    void load(date);
  });

  const col = (k: string) => v[k] ?? [];
  const battery = $derived(app.live?.info[`${app.meta?.inverter}.battery`] as
    | { capacityKwh?: number; maxSoc?: number; minSoc?: number; workingModeLabel?: string }
    | undefined);
  const batteryTemp = $derived(app.live?.values[inv('battery_temp')]?.v);
  const wifi = $derived.by(() => {
    const status = app.live?.values[inv('wifi_status')];
    const signal = app.live?.values[inv('wifi_signal')];
    if (!status) return '—';
    return status.v === 0 && signal ? `${status.label} (${fmtNum(signal.v, 0)} dBm)` : (status.label ?? '—');
  });
</script>

<div class="toolbar">
  <DateNav {date} unit="day" label={fmtDate(Date.parse(`${date}T12:00:00Z`))} onchange={(d) => (date = d)} />
</div>

<div class="grid two">
  <Chart
    title="Confronto tra le stringhe"
    subtitle="Le due stringhe sono identiche: le curve dovrebbero sovrapporsi"
    {x}
    {loading}
    unit="W"
    xFormat={fmtTime}
    series={[
      { label: 'Stringa 1', color: '--c-house', values: col('pv1_power') },
      { label: 'Stringa 2', color: '--c-grid', values: col('pv2_power') },
    ]}
  />
  <Chart
    title="Scostamento tra le stringhe"
    subtitle={`Calcolato sopra ${app.meta?.stringMinPvW ?? 500} W di produzione. Ricorrente alla stessa ora: ombra; costante: guasto o sporcizia`}
    {x}
    {loading}
    unit="%"
    yMin={0}
    xFormat={fmtTime}
    threshold={{ value: app.meta?.stringDeviationPct ?? 10, label: `soglia ${app.meta?.stringDeviationPct ?? 10} %` }}
    series={[{ label: 'Scostamento', color: '--c-house', values: col('string_deviation') }]}
  />
  <BarChart
    title="Rendimento giornaliero del mese"
    subtitle="kWh prodotti per kWh/m² di radiazione misurata dalla stazione (indicatore relativo)"
    {loading}
    unit={null}
    categories={perf.map((p) => ({ t: p.t, label: String(new Date(p.t + 12 * 3600_000).getUTCDate()), long: `${fmtDay(p.t + 12 * 3600_000)} · ${fmtNum(p.kwh, 1)} kWh / ${fmtNum(p.rad, 2)} kWh/m²` }))}
    series={[{ label: 'Rendimento', color: '--c-pv', values: perf.map((p) => p.ratio) }]}
  />
  <Chart
    title="Temperature"
    {x}
    {loading}
    unit="°C"
    xFormat={fmtTime}
    series={[
      { label: 'Inverter', color: '--c-load-3', values: col('inverter_temp') },
      { label: 'Batteria', color: '--c-battery', values: col('battery_temp') },
    ]}
  />
  {#if col('wifi_signal').some((p) => p !== null)}
    <Chart
      title="Segnale Wi-Fi della Dongle"
      subtitle="Più vicino a 0 = più forte; sotto −75 dBm è debole"
      {x}
      {loading}
      unit="dBm"
      xFormat={fmtTime}
      series={[{ label: 'Segnale', color: '--c-grid', values: col('wifi_signal') }]}
    />
  {/if}

  <section class="card">
    <h2>Batteria e connessione</h2>
    <table class="data info">
      <tbody>
        <tr><td>Capacità nominale</td><td>{battery?.capacityKwh ? `${fmtNum(battery.capacityKwh, 1)} kWh` : '—'}</td></tr>
        <tr><td>SOC massimo impostato</td><td>{battery?.maxSoc !== undefined ? `${battery.maxSoc} %` : '—'}</td></tr>
        <tr><td>SOC minimo impostato</td><td>{battery?.minSoc !== undefined ? `${battery.minSoc} %` : '—'}</td></tr>
        <tr><td>Modalità di lavoro</td><td>{battery?.workingModeLabel ?? '—'}</td></tr>
        <tr><td>Stato inverter</td><td>{app.live?.values[inv('inverter_status')]?.label ?? '—'}</td></tr>
        <tr><td>Stato batteria</td><td>{app.live?.values[inv('battery_status')]?.label ?? '—'}</td></tr>
        <tr><td>Temperatura batteria</td><td>{batteryTemp !== undefined ? `${fmtNum(batteryTemp, 1)} °C` : '—'}</td></tr>
        <tr><td>Connessione al cloud</td><td>{app.live?.values[inv('cloud_status')]?.label ?? '—'}</td></tr>
        <tr><td>Wi-Fi della Dongle</td><td>{wifi}</td></tr>
      </tbody>
    </table>
  </section>

  <section class="card">
    <div class="card-head"><h2>Stati e allarmi</h2><span class="muted small">ultimi 30 giorni</span></div>
    {#if events.length === 0}
      <p class="muted">Nessun evento registrato</p>
    {:else}
      <div class="scroll">
        <table class="data">
          <thead><tr><th>Quando</th><th>Cosa</th><th>Valore</th></tr></thead>
          <tbody>
            {#each events as e (`${e.key}${e.t}`)}
              <tr><td>{fmtDateTime(e.t)}</td><td>{e.name}</td><td>{e.label ?? e.value}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</div>

<style>
  .scroll {
    max-height: 300px;
    overflow: auto;
  }
  .info td:last-child {
    font-weight: 600;
  }
</style>

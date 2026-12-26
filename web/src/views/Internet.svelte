<script lang="ts">
  import Chart from '../components/Chart.svelte';
  import DateNav from '../components/DateNav.svelte';
  import { api } from '../lib/api';
  import { align } from '../lib/chart';
  import { app, findKey, lv } from '../lib/live.svelte';
  import { fmtDate, fmtDateTime, fmtDuration, fmtNum, fmtTime, isoDate } from '../lib/format';
  import { outages, type Outage } from '../lib/outages';

  const DRIVER = 'internet-dns';
  const CODES = ['latency', 'jitter', 'loss'] as const;

  let date = $state(isoDate(Date.now()));
  let loading = $state(false);
  let x = $state<number[]>([]);
  let v = $state<Record<string, (number | null)[]>>({});
  let list = $state<Outage[]>([]);

  async function load(d: string) {
    const statusKey = findKey(DRIVER, 'line_status');
    if (!statusKey) return;
    loading = true;
    try {
      const day = await api.kpi('day', d);
      const from = Date.parse(day.from);
      const to = Math.max(Math.min(Date.parse(day.to), Date.now()), from + 60_000);
      const [res, events] = await Promise.all([
        api.series(CODES.map((c) => findKey(DRIVER, c)!), from, to, '5m'),
        api.events(Date.now() - 30 * 86_400_000, Date.now(), statusKey),
      ]);
      const al = align(res.series);
      x = al.x;
      v = Object.fromEntries(res.series.map((s, i) => [s.key.split('.')[1]!, al.values[i]!]));
      list = outages(events);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void load(date);
  });

  const col = (k: string) => v[k] ?? [];
  const mean = (k: string) => {
    const vals = col(k).filter((n): n is number => n !== null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const status = $derived(lv(findKey(DRIVER, 'line_status') ?? ''));
</script>

{#if !findKey(DRIVER, 'latency')}
  <div class="card">Misura della connessione non configurata: aggiungi un dispositivo <code>{DRIVER}</code> in <code>devices.yaml</code>.</div>
{:else}
  <div class="toolbar">
    <DateNav {date} unit="day" label={fmtDate(Date.parse(`${date}T12:00:00Z`))} onchange={(d) => (date = d)} />
  </div>

  <div class="grid two">
    <Chart
      title="Latenza"
      subtitle="Tempo di risposta dei DNS pubblici. Il jitter è la variazione tra due misure: alto = chiamate a scatti"
      {x}
      {loading}
      unit="ms"
      yMin={0}
      xFormat={fmtTime}
      series={[
        { label: 'Latenza', color: '--c-house', values: col('latency') },
        { label: 'Jitter', color: '--c-grid', values: col('jitter') },
      ]}
    />
    <Chart
      title="Richieste perse"
      subtitle="Media su 5 minuti (10 misure). Qualche perdita isolata è normale"
      {x}
      {loading}
      unit="%"
      yMin={0}
      xFormat={fmtTime}
      series={[{ label: 'Perse', color: '--c-load-4', values: col('loss') }]}
    />

    <section class="card">
      <h2>Riepilogo del giorno</h2>
      <table class="data info">
        <tbody>
          <tr><td>Connessione adesso</td><td>{status?.label ?? '—'}</td></tr>
          <tr><td>Latenza media</td><td>{fmtNum(mean('latency'), 1)} ms</td></tr>
          <tr><td>Jitter medio</td><td>{fmtNum(mean('jitter'), 1)} ms</td></tr>
          <tr><td>Richieste perse</td><td>{fmtNum(mean('loss'), 2)} %</td></tr>
        </tbody>
      </table>
    </section>

    <section class="card">
      <div class="card-head"><h2>Interruzioni</h2><span class="muted small">ultimi 30 giorni</span></div>
      {#if list.length === 0}
        <p class="muted">Nessuna interruzione registrata</p>
      {:else}
        <div class="scroll">
          <table class="data">
            <thead><tr><th>Inizio</th><th>Durata</th></tr></thead>
            <tbody>
              {#each list as o (o.from)}
                <tr><td>{fmtDateTime(o.from)}</td><td>{o.to === null ? 'in corso' : fmtDuration(o.to - o.from)}</td></tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  </div>
{/if}

<style>
  .scroll {
    max-height: 300px;
    overflow: auto;
  }
  .info td:last-child {
    font-weight: 600;
  }
</style>

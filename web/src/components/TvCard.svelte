<script lang="ts">
  /** TV accesa o spenta, app in uso e ore di oggi; al tocco, ore al giorno per app e orari di accensione. */
  import { onDestroy } from 'svelte';
  import BarChart from './BarChart.svelte';
  import Icon from './Icon.svelte';
  import { api } from '../lib/api';
  import { SERIES_COLORS } from '../lib/chart';
  import { fmtDate, fmtDateTime, fmtDay, fmtDuration, fmtTime, isoDate } from '../lib/format';
  import { app, lv } from '../lib/live.svelte';
  import type { Outage } from '../lib/outages';
  import { appName, appPeriods, appSeries, hoursByDay, onPeriods } from '../lib/tv';

  interface Props {
    code: string;
    name: string;
  }
  let { code, name }: Props = $props();

  const DAYS = 14;
  const key = $derived(`${code}.on`);
  const on = $derived.by(() => {
    const v = lv(key)?.v;
    return v === undefined ? null : v === 1;
  });
  const problem = $derived(app.live?.devices.find((d) => d.code === code)?.lastError ?? null);

  let periods = $state<Outage[] | null>(null);
  let apps = $state<Map<string, Outage[]>>(new Map());
  let now = $state(Date.now());
  let dialog: HTMLDialogElement | undefined = $state();

  async function load() {
    try {
      const t = Date.now();
      // Un giorno in più: serve l'accensione che precede il primo giorno mostrato.
      const from = t - (DAYS + 1) * 86_400_000;
      const [onEvents, appEvents] = await Promise.all([api.events(from, t, key), api.events(from, t, `${code}.app`)]);
      periods = onPeriods(onEvents);
      apps = appPeriods(appEvents);
      now = t;
    } catch {
      /* restano i dati precedenti */
    }
  }
  void load();
  const timer = setInterval(load, 60_000);
  onDestroy(() => clearInterval(timer));

  const days = $derived(periods ? hoursByDay(periods, DAYS, now) : []);
  const todayMs = $derived((days.at(-1)?.hours ?? 0) * 3600_000);
  const series = $derived(
    appSeries(apps, days.map((d) => d.hours), DAYS, now).map((s, i) => ({ ...s, color: s.label === 'Altro' ? '--axis' : SERIES_COLORS[i]! })),
  );
  /** Con poche ore l'asse è in minuti. */
  const inMinutes = $derived(Math.max(0, ...days.map((d) => d.hours)) < 1.5);
  const current = $derived(on ? lv(`${code}.app`)?.label : undefined);
  const text = $derived.by(() => {
    if (on === null) return problem ? `Non letta: ${problem}` : 'In attesa della prima lettura';
    return `${on ? 'Accesa' : 'Spenta'}${current ? ` · ${appName(current)}` : ''}${todayMs >= 60_000 ? ` · oggi ${fmtDuration(todayMs)}` : ''}`;
  });
</script>

<button type="button" class="card tv" onclick={() => dialog?.showModal()}>
  <span class="badge-icon" class:on={on === true}><Icon name="tv" size={18} /></span>
  <span class="text">
    <span class="title">{name}</span>
    <span class="small muted">{text}</span>
  </span>
</button>

<dialog bind:this={dialog} aria-label={name} onclick={(e) => e.target === dialog && dialog?.close()}>
  <div class="body">
    <div class="head">
      <h2>{name}</h2>
      <button type="button" class="btn small" onclick={() => dialog?.close()}>Chiudi</button>
    </div>
    <BarChart
      title={inMinutes ? 'Minuti di accensione' : 'Ore di accensione'}
      subtitle={`Ultimi ${DAYS} giorni, ${series.length === 1 ? `solo ${series[0]!.label}` : 'per app'}`}
      categories={days.map((d) => ({ t: d.t, label: fmtDay(d.t), long: fmtDate(d.t) }))}
      series={inMinutes ? series.map((s) => ({ ...s, values: s.values.map((h) => h * 60) })) : series}
      mode="stacked"
      unit={inMinutes ? 'min' : 'h'}
      loading={periods === null}
    />
    <section class="card">
      <h2>Ultime accensioni</h2>
      {#if periods?.length}
        <ul>
          {#each periods.slice(0, 20) as p (p.from)}
            <li>
              <span>{fmtDateTime(p.from)} – {p.to === null ? 'adesso' : isoDate(p.to) === isoDate(p.from) ? fmtTime(p.to) : fmtDateTime(p.to)}</span>
              <span class="muted">{fmtDuration((p.to ?? now) - p.from)}</span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="muted small">Ancora nessuna accensione registrata.</p>
      {/if}
    </section>
  </div>
</dialog>

<style>
  .tv {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 12px 16px;
    border: 0;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .tv:focus-visible {
    outline: 2px solid var(--c-house);
    outline-offset: 2px;
  }
  .badge-icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 10px;
    background: var(--wash);
    color: var(--ink-2);
    flex: none;
  }
  .badge-icon.on {
    color: var(--c-house);
    background: color-mix(in srgb, var(--c-house) 16%, transparent);
  }
  .text {
    display: grid;
    min-width: 0;
  }
  .title {
    font-size: 0.98rem;
    font-weight: 600;
  }
  dialog {
    width: min(720px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    padding: 0;
    border: 0;
    border-radius: calc(var(--radius) + 4px);
    background: var(--page);
    color: var(--ink);
    overflow: auto;
  }
  dialog::backdrop {
    background: rgba(10, 12, 16, 0.45);
    backdrop-filter: blur(3px);
  }
  .body {
    display: grid;
    gap: 12px;
    padding: 18px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .head h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  ul {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 0;
    font-variant-numeric: tabular-nums;
  }
</style>

<script lang="ts">
  /** Termostato di un piano: temperatura, richiesta e comando a tempo. Il programma resta sul termostato. */
  import Icon from './Icon.svelte';
  import { api } from '../lib/api';
  import { app, lv } from '../lib/live.svelte';
  import { fmtDuration, fmtValue } from '../lib/format';

  interface Props {
    code: string;
    name: string;
    color: string;
  }
  let { code, name, color }: Props = $props();

  const STEP = 0.5;
  const TIMED = 2;
  /** Il cloud si legge ogni minuto: oltre 5 minuti il dato è vecchio. */
  const MAX_AGE = 5 * 60_000;
  const temperature = $derived(lv(`${code}.temperature`, MAX_AGE)?.v ?? null);
  const setpoint = $derived(lv(`${code}.setpoint`, MAX_AGE)?.v ?? null);
  const mode = $derived(lv(`${code}.mode`, MAX_AGE));
  const demand = $derived(lv(`${code}.demand`, MAX_AGE));
  const info = $derived(
    app.live?.info[`${code}.thermostat`] as { season: 'heat' | 'cool'; timedMinutes: number | null; min: number; max: number } | undefined,
  );
  const duration = $derived(info?.timedMinutes ? `per ${fmtDuration(info.timedMinutes * 60_000)}` : 'a tempo');

  /** Temperatura scelta e non ancora inviata. */
  let draft = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  const target = $derived(draft ?? setpoint);
  const ready = $derived(!busy && info !== undefined && target !== null && mode !== undefined);

  function nudge(delta: number) {
    if (target === null || !info) return;
    draft = Math.min(info.max, Math.max(info.min, Math.round((target + delta) / STEP) * STEP));
  }

  async function send(command: { setpoint: number } | { resume: true }) {
    busy = true;
    error = null;
    try {
      app.live = await api.setThermostat(code, command);
      draft = null;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<section class="card thermo">
  <div class="head">
    <span class="badge-icon" style:--c={`var(${color})`}><Icon name="thermometer" size={18} /></span>
    <h2>{name}</h2>
    <span class="small muted when">{mode?.label ?? 'Non raggiungibile'}</span>
  </div>
  <div class="now">
    <span class="value">{fmtValue(temperature, '°C')}</span>
    <span class="small muted">{demand?.label ?? '—'}</span>
  </div>
  <div class="set">
    <button type="button" class="btn step" aria-label={`Abbassa ${name}`} disabled={!ready} onclick={() => nudge(-STEP)}>−</button>
    <span class="target" aria-live="polite">{fmtValue(target, '°C')}</span>
    <button type="button" class="btn step" aria-label={`Alza ${name}`} disabled={!ready} onclick={() => nudge(STEP)}>+</button>
    <button type="button" class="btn apply" disabled={!ready || draft === null} onclick={() => draft !== null && send({ setpoint: draft })}>
      {busy ? 'Invio…' : `Applica ${duration}`}
    </button>
    {#if mode?.v === TIMED}
      <button type="button" class="btn" disabled={busy} onclick={() => send({ resume: true })}>Torna al programma</button>
    {/if}
  </div>
  {#if error}<p class="small err" role="alert">Comando non riuscito: {error}</p>{/if}
</section>

<style>
  .thermo {
    display: grid;
    gap: 12px;
    padding: 16px;
    align-content: start;
  }
  .head,
  .now,
  .set {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .now {
    align-items: baseline;
  }
  .set {
    flex-wrap: wrap;
  }
  .when {
    margin-left: auto;
  }
  .badge-icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 10px;
    color: var(--c);
    background: color-mix(in srgb, var(--c) 16%, transparent);
    flex: none;
  }
  .value {
    font-size: 1.8rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
  .target {
    min-width: 72px;
    text-align: center;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .step {
    min-width: 44px;
    min-height: 44px;
    font-size: 1.2rem;
  }
  .apply {
    min-height: 44px;
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .err {
    margin: 0;
    color: var(--critical);
  }
</style>

<script lang="ts">
  /** Accensione e spegnimento manuale di un relè (es. la luce esterna). */
  import Icon from './Icon.svelte';
  import { api } from '../lib/api';
  import { app, lv } from '../lib/live.svelte';
  import { fmtPower } from '../lib/format';

  interface Props {
    code: string;
    name: string;
  }
  let { code, name }: Props = $props();

  const key = $derived(`${code}.output`);
  const on = $derived.by(() => {
    const v = lv(key)?.v;
    return v === undefined ? null : v === 1;
  });
  const power = $derived(lv(`${code}.power`)?.v ?? null);

  let busy = $state(false);
  let error = $state<string | null>(null);

  async function toggle() {
    busy = true;
    error = null;
    try {
      const res = await api.setRelay(code, !on);
      // Subito lo stato confermato dal dispositivo; la potenza arriva con la prossima lettura.
      if (app.live) {
        app.live.values[key] = { t: res.t, v: res.on ? 1 : 0 };
        delete app.live.values[`${code}.power`];
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<section class="card relay">
  <span class="badge-icon" class:on={on === true}><Icon name="bulb" size={18} /></span>
  <div class="text">
    <h2>{name}</h2>
    {#if error}
      <span class="small err" role="alert">Comando non riuscito: {error}</span>
    {:else}
      <span class="small muted">
        {on === null ? 'Non raggiungibile' : on ? 'Accesa' : 'Spenta'}{#if on && power !== null}{` · ${fmtPower(power)}`}{/if}
      </span>
    {/if}
  </div>
  <button
    type="button"
    class="switch"
    role="switch"
    aria-checked={on === true}
    aria-label={name}
    disabled={busy || on === null}
    onclick={toggle}
  >
    <span class="knob"></span>
  </button>
</section>

<style>
  .relay {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 16px;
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
    color: var(--c-pv);
    background: color-mix(in srgb, var(--c-pv) 16%, transparent);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .err {
    color: var(--critical);
  }
  .switch {
    position: relative;
    flex: none;
    width: 52px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 16px;
    background: var(--axis);
    cursor: pointer;
    transition: background-color 0.15s ease;
  }
  /* Area di tocco di almeno 44 px. */
  .switch::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
  .switch[aria-checked='true'] {
    background: var(--good);
  }
  .switch:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .switch:focus-visible {
    outline: 2px solid var(--c-house);
    outline-offset: 2px;
  }
  .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    transition: transform 0.15s ease;
  }
  .switch[aria-checked='true'] .knob {
    transform: translateX(20px);
  }
</style>

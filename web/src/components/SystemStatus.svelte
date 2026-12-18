<script lang="ts">
  /** Stato del sistema: dispositivi, alert attivi, backup, buffer (spec §8.2). */
  import { app } from '../lib/live.svelte';
  import { ago } from '../lib/format';
  import { api } from '../lib/api';

  let open = $state(false);
  const live = $derived(app.live);
  const offline = $derived(live?.devices.filter((d) => !d.online) ?? []);
  const alerts = $derived(live?.alerts ?? []);
  const level = $derived(!app.connected ? 'critical' : alerts.length || offline.length ? 'serious' : 'good');
  const summary = $derived(
    !app.connected
      ? 'Connessione persa'
      : alerts.length
        ? `${alerts.length} ${alerts.length === 1 ? 'avviso' : 'avvisi'}`
        : offline.length
          ? `${offline.length} offline`
          : 'Tutto ok',
  );

  let tg = $state<{ busy: boolean; ok: boolean | null; msg: string }>({ busy: false, ok: null, msg: '' });
  async function telegramTest() {
    tg = { busy: true, ok: null, msg: 'invio…' };
    try {
      await api.telegramTest();
      tg = { busy: false, ok: true, msg: 'inviata: controlla la chat' };
    } catch (err) {
      tg = { busy: false, ok: false, msg: (err as Error).message };
    }
  }
</script>

<div class="wrap">
  <button class="btn status" aria-expanded={open} onclick={() => (open = !open)}>
    <span class="status-dot" style:background={`var(--${level})`}></span>{summary}
  </button>
  {#if open && live}
    <div class="panel card">
      {#if alerts.length}
        <h3 class="small">Avvisi</h3>
        <ul>
          {#each alerts as a (a.id)}
            <li><span class="status-dot" style:background="var(--critical)"></span>{a.message}{#if a.since}<span class="muted"> · {ago(a.since)}</span>{/if}</li>
          {/each}
        </ul>
      {/if}
      <h3 class="small">Dispositivi</h3>
      <ul>
        {#each live.devices as d (d.code)}
          <li>
            <span class="status-dot" style:background={d.online ? 'var(--good)' : 'var(--critical)'}></span>
            <span>{d.name}</span>
            <span class="muted">{d.online ? 'online' : 'offline'} · ultimo dato {ago(d.lastSuccess)}</span>
          </li>
        {/each}
      </ul>
      <h3 class="small">Sistema</h3>
      <ul>
        <li>
          <span class="status-dot" style:background={live.backup?.ok === false ? 'var(--critical)' : live.backup ? 'var(--good)' : 'var(--axis)'}></span>
          Backup: {live.backup ? `${live.backup.ok ? 'riuscito' : 'fallito'} ${ago(live.backup.time)}` : 'mai eseguito'}
        </li>
        <li>
          <span class="status-dot" style:background={live.buffer.lastFlushError ? 'var(--critical)' : 'var(--good)'}></span>
          Database: ultima scrittura {ago(live.buffer.lastFlushAt)} · {live.buffer.pending} righe in attesa
        </li>
        <li>
          <span class="status-dot" style:background={app.meta?.telegramConfigured ? 'var(--good)' : 'var(--axis)'}></span>
          Telegram: {app.meta?.telegramConfigured ? 'configurato' : 'non configurato (alert solo nel log)'}
        </li>
      </ul>
      {#if app.meta?.telegramConfigured}
        <div class="tg">
          <button class="btn small" disabled={tg.busy} onclick={telegramTest}>Invia notifica di prova</button>
          {#if tg.msg}
            <span class="small" role="status" class:err={tg.ok === false} class:muted={tg.ok !== false}>{tg.msg}</span>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
  }
  .panel {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    width: min(92vw, 380px);
    z-index: 20;
    box-shadow: 0 0 0 1px var(--ring), 0 8px 24px rgba(0, 0, 0, 0.18);
  }
  h3 {
    margin: 8px 0 4px;
    color: var(--ink-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
    font-size: 0.9rem;
  }
  .tg {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
  }
  .err {
    color: var(--critical);
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
</style>

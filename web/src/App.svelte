<script lang="ts">
  import { onMount } from 'svelte';
  import SystemStatus from './components/SystemStatus.svelte';
  import ThemeSwitch from './components/ThemeSwitch.svelte';
  import Icon from './components/Icon.svelte';
  import MetricDialog from './components/MetricDialog.svelte';
  import Now from './views/Now.svelte';
  import Today from './views/Today.svelte';
  import Periods from './views/Periods.svelte';
  import Consumption from './views/Consumption.svelte';
  import Plant from './views/Plant.svelte';
  import Climate from './views/Climate.svelte';
  import Internet from './views/Internet.svelte';
  import History from './views/History.svelte';
  import { app, startApp } from './lib/live.svelte';

  const ROUTES = [
    { id: 'ora', label: 'Ora', view: Now },
    { id: 'oggi', label: 'Oggi', view: Today },
    { id: 'periodi', label: 'Periodi', view: Periods },
    { id: 'consumi', label: 'Consumi', view: Consumption },
    { id: 'impianto', label: 'Impianto', view: Plant },
    { id: 'clima', label: 'Clima', view: Climate },
    { id: 'internet', label: 'Internet', view: Internet },
    { id: 'storico', label: 'Storico', view: History },
  ] as const;

  const fromHash = () => {
    const id = location.hash.replace(/^#\/?/, '');
    return ROUTES.find((r) => r.id === id) ?? ROUTES[0];
  };
  let route = $state(fromHash());

  onMount(() => {
    void startApp();
    const onHash = () => (route = fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });
</script>

<header>
  <div class="bar">
    <a class="brand" href="#/ora">
      <span class="logo"><Icon name="bolt" size={18} strokeWidth={2.2} /></span>kilowatto
    </a>
    <nav aria-label="Sezioni">
      {#each ROUTES as r (r.id)}
        <a href={`#/${r.id}`} aria-current={route.id === r.id ? 'page' : undefined}>{r.label}</a>
      {/each}
    </nav>
    <div class="actions">
      <ThemeSwitch />
      <SystemStatus />
    </div>
  </div>
</header>

<main>
  {#if app.error && !app.meta}
    <div class="card">Impossibile contattare il server: {app.error}</div>
  {:else if !app.meta}
    <p class="muted">Caricamento…</p>
  {:else}
    {#key route.id}
      <route.view />
    {/key}
  {/if}
</main>

{#if app.meta}<MetricDialog />{/if}

<style>
  header {
    position: sticky;
    top: 0;
    z-index: 30;
    background: color-mix(in srgb, var(--page) 78%, transparent);
    backdrop-filter: saturate(180%) blur(14px);
    -webkit-backdrop-filter: saturate(180%) blur(14px);
    border-bottom: 1px solid var(--ring);
  }
  /* Telefono: titolo e azioni sulla prima riga, sezioni sotto. Da 900 px: tutto su una riga. */
  .bar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas: 'brand . actions' 'nav nav nav';
    align-items: center;
    gap: 10px 12px;
    max-width: 1280px;
    margin: 0 auto;
    padding: 12px 16px 10px;
  }
  @media (min-width: 900px) {
    .bar {
      grid-template-areas: 'brand nav actions';
      gap: 20px;
      padding: 10px 16px;
    }
  }
  .brand {
    grid-area: brand;
  }
  nav {
    grid-area: nav;
    justify-self: start;
  }
  .actions {
    grid-area: actions;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .brand {
    font-weight: 700;
    font-size: 1.15rem;
    letter-spacing: -0.02em;
    color: var(--ink);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 9px;
    color: #fff;
    background: linear-gradient(135deg, var(--c-pv), var(--c-grid));
    box-shadow: 0 4px 12px -4px color-mix(in srgb, var(--c-grid) 60%, transparent);
  }
  nav {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    border-radius: 12px;
    background: var(--wash);
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }
  nav a {
    flex: none;
    padding: 6px 14px;
    border-radius: 9px;
    color: var(--ink-2);
    text-decoration: none;
    font-weight: 500;
    transition: background-color 0.15s, color 0.15s;
  }
  nav a:hover {
    color: var(--ink);
  }
  nav a[aria-current='page'] {
    color: var(--ink);
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--ring), 0 1px 3px rgba(15, 23, 42, 0.08);
    font-weight: 600;
  }
  main {
    max-width: 1280px;
    margin: 0 auto;
    padding: 18px 16px calc(28px + env(safe-area-inset-bottom));
  }
</style>

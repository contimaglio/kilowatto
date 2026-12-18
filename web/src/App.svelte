<script lang="ts">
  import { onMount } from 'svelte';
  import SystemStatus from './components/SystemStatus.svelte';
  import ThemeSwitch from './components/ThemeSwitch.svelte';
  import Now from './views/Now.svelte';
  import Today from './views/Today.svelte';
  import Periods from './views/Periods.svelte';
  import Consumption from './views/Consumption.svelte';
  import Plant from './views/Plant.svelte';
  import Climate from './views/Climate.svelte';
  import History from './views/History.svelte';
  import { app, startApp } from './lib/live.svelte';

  const ROUTES = [
    { id: 'ora', label: 'Ora', view: Now },
    { id: 'oggi', label: 'Oggi', view: Today },
    { id: 'periodi', label: 'Periodi', view: Periods },
    { id: 'consumi', label: 'Consumi', view: Consumption },
    { id: 'impianto', label: 'Impianto', view: Plant },
    { id: 'clima', label: 'Clima', view: Climate },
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
    <a class="brand" href="#/ora"><span class="bolt">⚡</span>kilowatto</a>
    <div class="actions">
      <ThemeSwitch />
      <SystemStatus />
    </div>
  </div>
  <nav aria-label="Sezioni">
    {#each ROUTES as r (r.id)}
      <a href={`#/${r.id}`} aria-current={route.id === r.id ? 'page' : undefined}>{r.label}</a>
    {/each}
  </nav>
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

<style>
  header {
    position: sticky;
    top: 0;
    z-index: 30;
    background: var(--page);
    box-shadow: 0 1px 0 var(--ring);
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    max-width: 1280px;
    margin: 0 auto;
    padding: 10px 16px 4px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .brand {
    font-weight: 700;
    font-size: 1.15rem;
    color: var(--ink);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .bolt {
    color: var(--c-pv);
  }
  nav {
    display: flex;
    gap: 4px;
    max-width: 1280px;
    margin: 0 auto;
    padding: 4px 12px 8px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  nav a {
    flex: none;
    padding: 6px 12px;
    border-radius: 8px;
    color: var(--ink-2);
    text-decoration: none;
  }
  nav a:hover {
    background: var(--wash);
  }
  nav a[aria-current='page'] {
    color: var(--ink);
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--ring);
    font-weight: 600;
  }
  main {
    max-width: 1280px;
    margin: 0 auto;
    padding: 16px 16px calc(24px + env(safe-area-inset-bottom));
  }
</style>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import EnvPanel from '../components/EnvPanel.svelte';
  import FlowDiagram, { type NodeId } from '../components/FlowDiagram.svelte';
  import StatTile from '../components/StatTile.svelte';
  import { api, type KpiResponse } from '../lib/api';
  import { loadColor, loadIcon } from '../lib/loads';
  import { openDrill } from '../lib/drill.svelte';
  import { app, findKey, inv, lv } from '../lib/live.svelte';
  import { ago, fmtEnergy, fmtPct, fmtPower, isoDate } from '../lib/format';

  const pv = $derived(lv(inv('pv_power'))?.v ?? null);
  const house = $derived(lv(inv('house_power'))?.v ?? null);
  const battery = $derived(lv(inv('battery_power'))?.v ?? null);
  const grid = $derived(lv(inv('grid_power'))?.v ?? null);
  const soc = $derived(lv(inv('soc'), 300_000)?.v ?? null);
  const threshold = $derived(app.meta?.gridImportThresholdW ?? 3500);
  const importW = $derived(grid !== null ? Math.max(0, -grid) : 0);

  const banner = $derived.by(() => {
    if (importW > threshold) return { level: 'critical', icon: '✕', text: `Prelievo dalla rete ${fmtPower(importW)}: oltre la soglia di ${fmtPower(threshold)}. Rischio distacco del contatore.` };
    if (importW > threshold * 0.85) return { level: 'warning', icon: '!', text: `Prelievo dalla rete ${fmtPower(importW)}: vicino alla soglia di ${fmtPower(threshold)}.` };
    return null;
  });

  const loads = $derived(
    (app.meta?.metrics ?? []).filter((m) => m.device !== app.meta?.inverter && m.code.endsWith('_power') && m.kind === 'gauge'),
  );

  let kpi = $state<KpiResponse | null>(null);
  let rainToday = $state<number | null>(null);
  async function loadKpi() {
    try {
      kpi = await api.kpi('day', isoDate(Date.now()));
    } catch {
      /* il riquadro resta vuoto */
      return;
    }
    // Pioggia da mezzanotte locale: somma della serie oraria (metrica aggregata per somma).
    const rainKey = findKey('toscana-cfr', 'rain');
    if (!rainKey) return;
    try {
      const res = await api.series([rainKey], Date.parse(kpi.from), Date.now(), '1h');
      const pts = res.series[0]?.points ?? [];
      rainToday = pts.length ? pts.reduce((a, p) => a + p[1], 0) : null;
    } catch {
      rainToday = null;
    }
  }
  void loadKpi();
  const timer = setInterval(loadKpi, 5 * 60_000);
  onDestroy(() => clearInterval(timer));

  /** Toccando un nodo del diagramma si apre il grafico della grandezza. */
  function openNode(id: NodeId): void {
    if (id === 'house') openDrill({ title: 'Consumo casa', icon: 'house', color: '--c-house', metrics: [{ key: inv('house_power') }] });
    if (id === 'pv') openDrill({ title: 'Produzione FV', icon: 'solarPanel', color: '--c-pv', metrics: [{ key: inv('pv_power') }] });
    if (id === 'grid')
      openDrill({
        title: 'Rete (positivo = immissione)',
        icon: 'bolt',
        color: '--c-grid',
        metrics: [{ key: inv('grid_power') }],
        threshold: { value: -threshold, label: 'Soglia prelievo' },
      });
    if (id === 'battery')
      openDrill({ title: 'Batteria', icon: 'battery', color: '--c-battery', metrics: [{ key: inv('soc') }, { key: inv('battery_power') }] });
  }

  const battInfo = $derived(app.live?.info[`${app.meta?.inverter}.battery`] as { minSoc?: number; maxSoc?: number } | undefined);
</script>

{#if banner}
  <div class="banner" role="alert" style:--lvl={`var(--${banner.level})`}>
    <span class="icon">{banner.icon}</span>{banner.text}
  </div>
{/if}

<div class="layout">
  <section class="card flow">
    <div class="card-head">
      <h2>Adesso</h2>
      <span class="muted small">aggiornato {ago(app.live?.values[inv('house_power')]?.t)}</span>
    </div>
    <FlowDiagram {pv} {house} {battery} {grid} {soc} minSoc={battInfo?.minSoc} onnode={openNode} />
  </section>

  <div class="mid">
    {#if loads.length}<h2 class="section first">Carichi</h2>{/if}
    <div class="tiles">
    {#each loads as m (m.key)}
      <StatTile
        label={m.name.replace(/^Potenza /, '')}
        value={fmtPower(lv(m.key)?.v ?? null)}
        icon={loadIcon(m.key)}
        color={loadColor(m.key, app.meta?.consumers ?? [])}
        onclick={() =>
          openDrill({
            title: m.name.replace(/^Potenza /, ''),
            icon: loadIcon(m.key),
            color: loadColor(m.key, app.meta?.consumers ?? []),
            metrics: [{ key: m.key, color: loadColor(m.key, app.meta?.consumers ?? []) }],
          })}
      />
    {/each}
    </div>
    <h2 class="section">Oggi finora</h2>
    <div class="tiles">
      <StatTile href="#/oggi" label="Prodotto" color="--c-pv" icon="solarPanel" value={fmtEnergy(kpi?.totals.production)} />
      <StatTile href="#/oggi" label="Consumato" color="--c-house" icon="house" value={fmtEnergy(kpi?.totals.consumption)} />
      <StatTile href="#/oggi" label="Immesso" color="--c-grid" icon="arrowUp" value={fmtEnergy(kpi?.totals.exported)} />
      <StatTile href="#/oggi" label="Prelevato" color="--c-grid" icon="arrowDown" value={fmtEnergy(kpi?.totals.imported)} />
      <StatTile href="#/oggi" label="Autoconsumo" icon="loop" value={fmtPct(kpi?.totals.selfConsumptionPct)} sub="della produzione usata in casa" />
      <StatTile href="#/oggi" label="Autosufficienza" icon="leaf" value={fmtPct(kpi?.totals.selfSufficiencyPct)} sub="del consumo coperto da FV e batteria" />
    </div>
  </div>

  <div class="env">
    <EnvPanel {rainToday} />
  </div>
</div>

<style>
  .banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    margin-bottom: 12px;
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: inset 4px 0 0 var(--lvl), 0 0 0 1px var(--ring);
    font-weight: 600;
  }
  .banner .icon {
    display: inline-grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--lvl);
    color: #0b0b0b;
    flex: none;
  }
  /* Sinistra: flussi · centro: energia · destra: ambiente (camera e stazione meteo). */
  .layout {
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'flow' 'tiles' 'env';
  }
  .flow {
    grid-area: flow;
  }
  .mid {
    grid-area: tiles;
    min-width: 0;
  }
  .env {
    grid-area: env;
  }
  @media (min-width: 900px) {
    .layout {
      grid-template-columns: minmax(340px, 420px) minmax(0, 1fr);
      grid-template-areas: 'flow tiles' 'flow env';
      align-items: start;
    }
  }
  @media (min-width: 1200px) {
    .layout {
      grid-template-columns: minmax(340px, 400px) minmax(0, 1fr) minmax(260px, 300px);
      grid-template-areas: 'flow tiles env';
    }
  }
  .section {
    margin: 20px 0 10px;
  }
  .section.first {
    margin-top: 0;
  }
  @media (min-width: 900px) {
    .section.first {
      margin-top: 4px;
    }
  }
</style>

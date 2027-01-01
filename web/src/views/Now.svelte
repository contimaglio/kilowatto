<script lang="ts">
  import { onDestroy } from 'svelte';
  import EnergySankey from '../components/EnergySankey.svelte';
  import EnvPanel from '../components/EnvPanel.svelte';
  import Gauge from '../components/Gauge.svelte';
  import FlowDiagram, { type NodeId } from '../components/FlowDiagram.svelte';
  import RelaySwitch from '../components/RelaySwitch.svelte';
  import TvCard from '../components/TvCard.svelte';
  import StatTile from '../components/StatTile.svelte';
  import { api, type KpiResponse } from '../lib/api';
  import { loadColor, loadIcon } from '../lib/loads';
  import { openDrill } from '../lib/drill.svelte';
  import { app, findKey, inv, lv } from '../lib/live.svelte';
  import { ago, fmtNum, fmtPct, fmtPower, isoDate } from '../lib/format';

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

  /** Scala dei gauge: prelievo fino alla soglia del contatore, FV fino alla potenza nominale. */
  const PV_MAX_W = 6000;
  const gridStatus = $derived.by(() => {
    if (importW > threshold) return { level: 'critical' as const, text: 'oltre la soglia' };
    if (importW > threshold * 0.85) return { level: 'warning' as const, text: 'vicino alla soglia' };
    return null;
  });
  const kw = (w: number) => `${fmtNum(w / 1000, w % 1000 === 0 ? 0 : 1)} kW`;

  const loads = $derived(
    (app.meta?.metrics ?? []).filter((m) => m.device !== app.meta?.inverter && m.code.endsWith('_power') && m.kind === 'gauge'),
  );

  const relays = $derived((app.meta?.devices ?? []).filter((d) => d.driver === 'shelly-gen1-relay'));
  const tvs = $derived((app.meta?.devices ?? []).filter((d) => d.driver === 'lg-webos'));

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
    <FlowDiagram {pv} {house} {battery} {grid} {soc} onnode={openNode} />
  </section>

  <div class="mid">
    <div class="gauges">
      <Gauge
        label="Prelievo rete"
        icon="bolt"
        color="--c-grid"
        value={grid === null ? null : importW}
        max={threshold}
        display={grid === null ? '—' : fmtPower(importW)}
        maxLabel={kw(threshold)}
        mark={0.85}
        status={gridStatus}
        onclick={() => openNode('grid')}
      />
      <Gauge
        label="Fotovoltaico"
        icon="solarPanel"
        color="--c-pv"
        value={pv}
        max={PV_MAX_W}
        display={fmtPower(pv)}
        maxLabel={kw(PV_MAX_W)}
        onclick={() => openNode('pv')}
      />
      <Gauge
        label="Batteria"
        icon="battery"
        color="--c-battery"
        value={soc}
        max={100}
        display={fmtPct(soc)}
        maxLabel="100 %"
        onclick={() => openNode('battery')}
      />
    </div>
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
    {#each relays as r (r.code)}
      <RelaySwitch code={r.code} name={r.name} />
    {/each}
    {#each tvs as d (d.code)}
      <TvCard code={d.code} name={d.name} />
    {/each}
  </div>

  <div class="env">
    <EnvPanel {rainToday} />
  </div>
</div>

<div class="today">
  <EnergySankey
    title="Oggi finora"
    totals={kpi?.totals ?? null}
    consumers={app.meta?.consumers ?? []}
    subtitle={kpi ? `Autoconsumo ${fmtPct(kpi.totals.selfConsumptionPct)} · autosufficienza ${fmtPct(kpi.totals.selfSufficiencyPct)}` : 'Flussi di energia da mezzanotte'}
    link={{ href: '#/consumi', label: 'Consumi ›' }}
    loading={kpi === null}
  />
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
  .gauges {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  @media (max-width: 520px) {
    .gauges {
      gap: 8px;
    }
  }
  .today {
    margin-top: 12px;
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
    display: flex;
    flex-direction: column;
    gap: 12px;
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
      /* le tre colonne hanno la stessa altezza */
      align-items: stretch;
    }
    .flow {
      display: flex;
      flex-direction: column;
    }
    /* diagramma centrato nello spazio in più */
    .flow :global(svg) {
      margin: auto;
    }
    .mid .tiles {
      flex: 1;
      grid-auto-rows: 1fr;
    }
    .env {
      display: flex;
      flex-direction: column;
    }
    .env > :global(.card) {
      flex: 1;
      align-content: start;
    }
  }
</style>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import FlowDiagram from '../components/FlowDiagram.svelte';
  import StatTile from '../components/StatTile.svelte';
  import { api, type KpiResponse } from '../lib/api';
  import { app, findKey, inv, lv } from '../lib/live.svelte';
  import { ago, fmtEnergy, fmtPct, fmtPower, fmtValue, isoDate } from '../lib/format';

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

  const htTemp = $derived(findKey('shelly-gen1-ht', 'temperature'));
  const htHum = $derived(findKey('shelly-gen1-ht', 'humidity'));
  const outTemp = $derived(findKey('toscana-cfr', 'outdoor_temp'));
  const outHum = $derived(findKey('toscana-cfr', 'outdoor_humidity'));
  const loads = $derived(
    (app.meta?.metrics ?? []).filter((m) => m.device !== app.meta?.inverter && m.code.endsWith('_power') && m.kind === 'gauge'),
  );

  let kpi = $state<KpiResponse | null>(null);
  async function loadKpi() {
    try {
      kpi = await api.kpi('day', isoDate(Date.now()));
    } catch {
      /* il riquadro resta vuoto */
    }
  }
  void loadKpi();
  const timer = setInterval(loadKpi, 5 * 60_000);
  onDestroy(() => clearInterval(timer));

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
    <FlowDiagram {pv} {house} {battery} {grid} {soc} />
  </section>

  <div class="tiles">
    <StatTile label="Consumo casa" color="--c-house" value={fmtPower(house)} />
    <StatTile label="Produzione FV" color="--c-pv" value={fmtPower(pv)} />
    <StatTile
      label="Rete"
      color="--c-grid"
      value={fmtPower(grid === null ? null : Math.abs(grid))}
      sub={grid === null ? '' : grid >= 0 ? 'immissione' : 'prelievo'}
    />
    <StatTile
      label="Batteria"
      color="--c-battery"
      value={fmtPct(soc)}
      sub={battery === null ? '' : `${fmtPower(Math.abs(battery))} ${battery > 0 ? 'in carica' : battery < 0 ? 'in scarica' : ''}${battInfo?.minSoc !== undefined ? ` · min ${battInfo.minSoc}%` : ''}`}
    />
    {#each loads as m (m.key)}
      <StatTile label={m.name.replace(/^Potenza /, '')} value={fmtPower(lv(m.key)?.v ?? null)} />
    {/each}
    {#if htTemp}
      <StatTile
        label="Camera da letto"
        value={fmtValue(lv(htTemp, 3 * 3600_000)?.v ?? null, '°C')}
        sub={`${htHum ? fmtValue(lv(htHum, 3 * 3600_000)?.v ?? null, '%') : ''} · ${ago(app.live?.values[htTemp]?.t)}`}
      />
    {/if}
    {#if outTemp}
      <StatTile
        label="Esterno"
        value={fmtValue(lv(outTemp, 3 * 3600_000)?.v ?? null, '°C')}
        sub={`${outHum ? fmtValue(lv(outHum, 3 * 3600_000)?.v ?? null, '%') : ''} · ${ago(app.live?.values[outTemp]?.t)}`}
      />
    {/if}
  </div>
</div>

<h2 class="section">Oggi finora</h2>
<div class="tiles">
  <StatTile label="Prodotto" color="--c-pv" value={fmtEnergy(kpi?.totals.production)} />
  <StatTile label="Consumato" color="--c-house" value={fmtEnergy(kpi?.totals.consumption)} />
  <StatTile label="Immesso" color="--c-grid" value={fmtEnergy(kpi?.totals.exported)} />
  <StatTile label="Prelevato" color="--c-grid" value={fmtEnergy(kpi?.totals.imported)} />
  <StatTile label="Autoconsumo" value={fmtPct(kpi?.totals.selfConsumptionPct)} sub="della produzione usata in casa" />
  <StatTile label="Autosufficienza" value={fmtPct(kpi?.totals.selfSufficiencyPct)} sub="del consumo coperto da FV e batteria" />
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
  .layout {
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
  }
  @media (min-width: 900px) {
    .layout {
      grid-template-columns: minmax(340px, 440px) minmax(0, 1fr);
      align-items: start;
    }
  }
  .section {
    margin: 20px 0 10px;
  }
</style>

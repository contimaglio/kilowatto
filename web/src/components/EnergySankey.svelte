<script lang="ts">
  /**
   * Diagramma di Sankey dei flussi di energia di un periodo (kWh), in SVG senza librerie.
   * Tre colonne: fonti (FV, batteria, rete) → destinazioni (rete, batteria, casa) → carichi della casa.
   *
   * Flussi ricavati dai totali KPI:
   *   rete → casa = prelevato · batteria → casa = scaricato · FV → casa = consumo − prelevato − scaricato
   *   FV → batteria = caricato (si assume che la batteria si carichi solo dal FV) · FV → rete = immesso
   *   casa → carico = energia del sottocontatore · casa → non misurato = consumo − carichi misurati
   */
  import type { IconName } from './Icon.svelte';
  import type { KpiResponse } from '../lib/api';
  import { openDrill } from '../lib/drill.svelte';
  import { app } from '../lib/live.svelte';
  import { OTHER_COLOR, consumerColor, loadIcon } from '../lib/loads';
  import { fmtEnergy, fmtNum } from '../lib/format';

  interface Props {
    totals: KpiResponse['totals'] | null;
    consumers: Array<{ key: string; name: string }>;
    title?: string;
    subtitle?: string;
    /** Link facoltativo nell'intestazione (es. verso la vista Consumi). */
    link?: { href: string; label: string };
    loading?: boolean;
  }
  let { totals, consumers, title = 'Flussi di energia', subtitle = '', link, loading = false }: Props = $props();

  interface NodeDef {
    id: string;
    col: 0 | 1 | 2;
    label: string;
    value: number;
    color: string;
    icon: IconName;
    /** Metrica di potenza da aprire al tocco. */
    drill?: string;
  }
  interface LinkDef {
    from: string;
    to: string;
    value: number;
  }

  /** Sotto questa soglia (kWh) nodi e flussi non si disegnano. */
  const MIN = 0.005;
  const NODE_W = 12;
  const uid = `sk${Math.random().toString(36).slice(2, 8)}`;

  let width = $state(0);
  let showTable = $state(false);
  let hover = $state<string | null>(null);
  let tip = $state<{ x: number; y: number; title: string; lines: string[] } | null>(null);
  let wrap: HTMLDivElement | undefined = $state();

  const pos = (v: number | null | undefined) => Math.max(0, v ?? 0);

  const model = $derived.by(() => {
    if (!totals || totals.consumption === null || totals.consumption <= MIN) return null;
    const inv = app.meta?.inverter ?? 'inverter';
    const cons = pos(totals.consumption);
    const imp = pos(totals.imported);
    const dis = pos(totals.discharged);
    const chg = pos(totals.charged);
    const exp = pos(totals.exported);
    const pvHouse = Math.max(0, cons - imp - dis);

    const loads: NodeDef[] = consumers
      .map((c, i) => ({
        id: c.key,
        col: 2 as const,
        label: c.name,
        value: pos(totals.consumers[c.key]),
        color: consumerColor(i),
        icon: loadIcon(c.key),
        drill: c.key.replace(/_energy$/, '_power'),
      }))
      .filter((n) => n.value > MIN)
      .sort((a, b) => b.value - a.value);
    const measured = loads.reduce((s, n) => s + n.value, 0);
    const unmeasured = Math.max(0, cons - measured);
    const otherKey = app.meta?.metrics.find((m) => m.code === 'other_power')?.key;
    if (unmeasured > MIN) loads.push({ id: 'other', col: 2, label: 'Non misurato', value: unmeasured, color: OTHER_COLOR, icon: 'more', drill: otherKey });

    const fixed: NodeDef[] = [
      { id: 'pv', col: 0, label: 'Fotovoltaico', value: pvHouse + chg + exp, color: '--c-pv', icon: 'solarPanel', drill: `${inv}.pv_power` },
      { id: 'bat', col: 0, label: 'Batteria', value: dis, color: '--c-battery', icon: 'batteryOut', drill: `${inv}.battery_power` },
      { id: 'grid', col: 0, label: 'Rete', value: imp, color: '--c-grid', icon: 'arrowDown', drill: `${inv}.grid_power` },
      { id: 'exp', col: 1, label: 'Immessa in rete', value: exp, color: '--c-grid', icon: 'arrowUp', drill: `${inv}.grid_power` },
      { id: 'chg', col: 1, label: 'In batteria', value: chg, color: '--c-battery', icon: 'batteryIn', drill: `${inv}.battery_power` },
      { id: 'house', col: 1, label: 'Casa', value: Math.max(cons, measured), color: '--c-house', icon: 'house', drill: `${inv}.house_power` },
    ];
    const nodes = [...fixed, ...loads].filter((n) => n.value > MIN);

    const links: LinkDef[] = [
      { from: 'pv', to: 'exp', value: exp },
      { from: 'pv', to: 'chg', value: chg },
      { from: 'pv', to: 'house', value: pvHouse },
      { from: 'bat', to: 'house', value: dis },
      { from: 'grid', to: 'house', value: imp },
      ...loads.map((n) => ({ from: 'house', to: n.id, value: n.value })),
    ].filter((l) => l.value > MIN);

    return { nodes, links, cons };
  });

  const narrow = $derived(width > 0 && width < 560);
  const FONT = $derived(narrow ? 11 : 12.5);
  const GAP = 30; // spazio tra i nodi di una colonna: basta per un'etichetta su due righe

  const layout = $derived.by(() => {
    if (!model || width === 0) return null;
    const labelL = narrow ? 80 : 118;
    const labelR = narrow ? 118 : 196;
    const xs = [labelL, Math.round((labelL + width - labelR - NODE_W) / 2), width - labelR - NODE_W];
    const cols = [0, 1, 2].map((c) => model.nodes.filter((n) => n.col === c));
    const height = Math.max(narrow ? 280 : 320, cols[2]!.length * 34 + 40);
    const pad = 8;
    // Una sola scala per tutte le colonne, così lo spessore è confrontabile ovunque.
    const k = Math.min(
      ...cols.map((list) => {
        const tot = list.reduce((s, n) => s + n.value, 0);
        return tot > 0 ? (height - 2 * pad - (list.length - 1) * GAP) / tot : Infinity;
      }),
    );
    const box = new Map<string, { x: number; y: number; h: number; n: NodeDef }>();
    cols.forEach((list, c) => {
      const hs = list.map((n) => Math.max(2, n.value * k));
      const colH = hs.reduce((s, h) => s + h, 0) + (list.length - 1) * GAP;
      let y = pad + (height - 2 * pad - colH) / 2;
      list.forEach((n, i) => {
        box.set(n.id, { x: xs[c]!, y, h: hs[i]!, n });
        y += hs[i]! + GAP;
      });
    });
    // Posizione dei flussi sui nodi: in uscita ordinati per la y della destinazione, in entrata per la y della fonte.
    const outY = new Map<string, number>();
    const inY = new Map<string, number>();
    const sorted = [...model.links].sort((a, b) => box.get(a.to)!.y - box.get(b.to)!.y);
    const placed = sorted.map((l) => {
      const s = box.get(l.from)!;
      const t = box.get(l.to)!;
      const h = Math.max(1, l.value * k);
      const y0 = s.y + (outY.get(l.from) ?? 0);
      outY.set(l.from, (outY.get(l.from) ?? 0) + h);
      return { l, s, t, h, y0, y1: 0 };
    });
    [...placed]
      .sort((a, b) => a.s.y - b.s.y)
      .forEach((p) => {
        p.y1 = p.t.y + (inY.get(p.l.to) ?? 0);
        inY.set(p.l.to, (inY.get(p.l.to) ?? 0) + p.h);
      });
    const paths = placed.map((p) => {
      const x0 = p.s.x + NODE_W;
      const x1 = p.t.x;
      const xm = (x0 + x1) / 2;
      const d = `M${x0},${p.y0}C${xm},${p.y0} ${xm},${p.y1} ${x1},${p.y1}L${x1},${p.y1 + p.h}C${xm},${p.y1 + p.h} ${xm},${p.y0 + p.h} ${x0},${p.y0 + p.h}Z`;
      return { id: `${p.l.from}-${p.l.to}`, d, x0, x1, link: p.l, from: p.s.n, to: p.t.n };
    });
    return { height, boxes: [...box.values()], paths };
  });

  const pct = (v: number) => (model && model.cons > 0 ? `${fmtNum((v / model.cons) * 100, 0)} %` : '');
  const short = (s: string) => {
    const max = narrow ? 19 : 28;
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  };

  function place(e: PointerEvent, title: string, lines: string[]): void {
    if (!wrap) return;
    const r = wrap.getBoundingClientRect();
    tip = { x: e.clientX - r.left, y: e.clientY - r.top, title, lines };
  }
  function linkTip(e: PointerEvent, p: { link: LinkDef; from: NodeDef; to: NodeDef }): void {
    hover = `${p.link.from}-${p.link.to}`;
    place(e, `${p.from.label} → ${p.to.label}`, [fmtEnergy(p.link.value), p.to.id === 'exp' || p.to.id === 'chg' ? '' : `${pct(p.link.value)} del consumo`].filter(Boolean));
  }
  function nodeTip(e: PointerEvent, n: NodeDef): void {
    hover = n.id;
    place(e, n.label, [fmtEnergy(n.value), n.col === 2 ? `${pct(n.value)} del consumo` : ''].filter(Boolean));
  }
  function leave(): void {
    hover = null;
    tip = null;
  }
  const lit = (p: { id: string; link: LinkDef }) => hover === null || hover === p.id || hover === p.link.from || hover === p.link.to;

  function drill(n: NodeDef): void {
    if (!n.drill) return;
    openDrill({ title: n.label, icon: n.icon, color: n.color === OTHER_COLOR ? undefined : n.color, metrics: [{ key: n.drill, color: n.color }] });
  }
</script>

<section class="card" class:loading>
  <div class="card-head">
    <div>
      <h2>{title}</h2>
      <div class="muted small">{subtitle || 'Da dove arriva l\'energia e dove va'}</div>
    </div>
    <div class="actions">
      {#if link}<a class="btn small" href={link.href}>{link.label}</a>{/if}
      <button class="btn small" aria-pressed={showTable} onclick={() => (showTable = !showTable)}>Tabella</button>
    </div>
  </div>

  <div class="wrap" bind:this={wrap} bind:clientWidth={width}>
    {#if !model}
      <div class="empty muted">Nessun dato nel periodo</div>
    {:else if layout}
      <svg width={width} height={layout.height} role="img" aria-label="Diagramma dei flussi di energia del periodo">
        <defs>
          {#each layout.paths as p (p.id)}
            <linearGradient id={`${uid}-${p.id}`} gradientUnits="userSpaceOnUse" x1={p.x0} x2={p.x1} y1="0" y2="0">
              <stop offset="0" style:stop-color={`var(${p.from.color})`} />
              <stop offset="1" style:stop-color={`var(${p.to.color})`} />
            </linearGradient>
          {/each}
        </defs>

        {#each layout.paths as p (p.id)}
          <path
            d={p.d}
            class="link"
            class:dim={!lit(p)}
            fill={`url(#${uid}-${p.id})`}
            role="presentation"
            onpointermove={(e) => linkTip(e, p)}
            onpointerleave={leave}
          />
        {/each}

        {#each layout.boxes as b (b.n.id)}
          {@const right = b.n.col === 2}
          <!-- su schermi stretti: "Casa" a sinistra, "In batteria"/"Immessa" sopra il nodo (a destra i flussi verso i carichi sono fitti) -->
          {@const above = narrow && b.n.col === 1 && b.n.id !== 'house'}
          {@const left = b.n.col === 0 || (narrow && b.n.id === 'house')}
          {@const tx = above ? b.x + NODE_W / 2 : left ? b.x - 6 : b.x + NODE_W + 6}
          {@const anchor = above ? 'middle' : left ? 'end' : 'start'}
          {@const cy = b.y + b.h / 2}
          <g
            class="node"
            class:dim={hover !== null && hover !== b.n.id && !layout.paths.some((p) => (p.link.from === b.n.id || p.link.to === b.n.id) && (hover === p.id || hover === p.link.from || hover === p.link.to))}
            role="button"
            tabindex="0"
            aria-label={`${b.n.label}: ${fmtEnergy(b.n.value)}. Apri il grafico`}
            onclick={() => drill(b.n)}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                drill(b.n);
              }
            }}
            onpointermove={(e) => nodeTip(e, b.n)}
            onpointerleave={leave}
          >
            <!-- area di tocco più grande del nodo -->
            <rect x={b.x - 4} y={cy - Math.max(b.h, 22) / 2} width={NODE_W + 8} height={Math.max(b.h, 22)} fill="transparent" />
            <rect x={b.x} y={b.y} width={NODE_W} height={b.h} rx="3" style:fill={`var(${b.n.color})`} />
            <text x={tx} y={above ? b.y - 6 - FONT : cy - 2} text-anchor={anchor} class="name" class:halo={b.n.col === 1} style:font-size={`${FONT}px`}>
              {short(narrow && b.n.id === 'exp' ? 'Immessa' : b.n.label)}
            </text>
            <text x={tx} y={above ? b.y - 5 : cy + FONT + 1} text-anchor={anchor} class="val" class:halo={b.n.col === 1} style:font-size={`${FONT - 1}px`}>
              {fmtEnergy(b.n.value)}{right ? ` · ${pct(b.n.value)}` : ''}
            </text>
          </g>
        {/each}
      </svg>

      {#if tip}
        <div class="u-tooltip tip" style:left={`${Math.min(tip.x + 14, width - 190)}px`} style:top={`${Math.max(0, tip.y - 10)}px`}>
          <div class="muted">{tip.title}</div>
          {#each tip.lines as line, i (i)}
            {#if i === 0}<strong>{line}</strong>{:else}<div>{line}</div>{/if}
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  {#if showTable && model}
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Da</th><th>A</th><th>Energia</th><th>Quota del consumo</th></tr></thead>
        <tbody>
          {#each model.links as l (`${l.from}-${l.to}`)}
            {@const from = model.nodes.find((n) => n.id === l.from)}
            {@const to = model.nodes.find((n) => n.id === l.to)}
            <tr>
              <td>{from?.label}</td>
              <td><span class="key" style:background={`var(${to?.color})`}></span>{to?.label}</td>
              <td>{fmtEnergy(l.value)}</td>
              <td>{l.to === 'exp' || l.to === 'chg' ? '—' : pct(l.value)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  .actions {
    display: flex;
    gap: 6px;
    flex: none;
  }
  .actions a {
    text-decoration: none;
    color: inherit;
  }
  .wrap {
    position: relative;
    width: 100%;
  }
  svg {
    display: block;
    overflow: visible;
  }
  .empty {
    display: grid;
    place-items: center;
    height: 200px;
  }
  .link {
    opacity: 0.38;
    transition: opacity 0.15s ease;
  }
  .link:hover {
    opacity: 0.62;
  }
  .link.dim {
    opacity: 0.12;
  }
  .node {
    cursor: pointer;
    outline: none;
    transition: opacity 0.15s ease;
  }
  .node.dim {
    opacity: 0.45;
  }
  .node:focus-visible rect:nth-child(2) {
    stroke: var(--ink);
    stroke-width: 2;
  }
  .name {
    fill: var(--ink);
    font-weight: 600;
  }
  .val {
    fill: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  /* Le etichette della colonna centrale stanno sopra i flussi: alone del colore della card. */
  .halo {
    paint-order: stroke;
    stroke: var(--surface);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .tip {
    position: absolute;
    pointer-events: none;
    min-width: 140px;
  }
  .table-wrap {
    max-height: 300px;
    overflow: auto;
    margin-top: 8px;
  }
  .key {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    margin-right: 6px;
    vertical-align: -1px;
  }
</style>

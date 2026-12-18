<script lang="ts" module>
  export type NodeId = 'pv' | 'grid' | 'house' | 'battery';
</script>

<script lang="ts">
  /**
   * Flusso energetico in tempo reale: FV, rete, batteria e casa collegati a un nodo centrale.
   * Il verso delle particelle indica la direzione, la velocità cresce con la potenza.
   * Con prefers-reduced-motion le particelle restano ferme (il verso è dato dalle frecce).
   */
  import Icon, { type IconName } from './Icon.svelte';
  import { fmtPower, fmtPct } from '../lib/format';

  const NODE_ICON: Record<string, IconName> = { pv: 'solarPanel', grid: 'bolt', house: 'house', battery: 'battery' };

  interface Props {
    pv: number | null;
    house: number | null;
    battery: number | null; // >0 carica
    grid: number | null; // >0 immissione
    soc: number | null;
    /** SOC minimo impostato sull'inverter, mostrato sotto la batteria. */
    minSoc?: number;
    /** Tocco su un nodo (apre il grafico della grandezza). */
    onnode: (id: NodeId) => void;
  }
  let { pv, house, battery, grid, soc, minSoc, onnode }: Props = $props();

  const W = 340;
  const H = 300;
  const C = { x: W / 2, y: H / 2 };
  const nodes = {
    pv: { x: W / 2, y: 44, label: 'Fotovoltaico', color: '--c-pv' },
    grid: { x: 52, y: H / 2, label: 'Rete', color: '--c-grid' },
    house: { x: W - 52, y: H / 2, label: 'Casa', color: '--c-house' },
    battery: { x: W / 2, y: H - 44, label: 'Batteria', color: '--c-battery' },
  };

  /** Linee: verso "in" = dal nodo al centro, "out" = dal centro al nodo. */
  const links = $derived([
    { id: 'pv', node: nodes.pv, power: Math.max(0, pv ?? 0), dir: 'in' as const, sub: '' },
    {
      id: 'grid',
      node: nodes.grid,
      power: Math.abs(grid ?? 0),
      dir: (grid ?? 0) >= 0 ? ('out' as const) : ('in' as const),
      sub: grid === null ? '' : grid >= 0 ? 'immissione' : 'prelievo',
    },
    { id: 'house', node: nodes.house, power: Math.max(0, house ?? 0), dir: 'out' as const, sub: 'consumo' },
    {
      id: 'battery',
      node: nodes.battery,
      power: Math.abs(battery ?? 0),
      dir: (battery ?? 0) >= 0 ? ('out' as const) : ('in' as const),
      sub:
        battery === null
          ? ''
          : `${battery > 0 ? 'in carica' : battery < 0 ? 'in scarica' : 'ferma'}${minSoc !== undefined ? ` · min ${minSoc}%` : ''}`,
    },
  ]);

  const values = $derived({ pv, grid, house, battery });

  function pathFor(n: { x: number; y: number }, dir: 'in' | 'out'): string {
    // accorcia la linea per non sovrapporsi ai cerchi (r = 30 nodi, 6 centro)
    const dx = C.x - n.x;
    const dy = C.y - n.y;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const a = { x: n.x + ux * 32, y: n.y + uy * 32 };
    const b = { x: C.x - ux * 8, y: C.y - uy * 8 };
    return dir === 'in' ? `M${a.x},${a.y}L${b.x},${b.y}` : `M${b.x},${b.y}L${a.x},${a.y}`;
  }

  /** Durata dell'animazione: più potenza → più veloce (da 3 s a 0,6 s). */
  const duration = (w: number) => `${Math.max(0.6, 3 - Math.log10(Math.max(1, w)) * 0.6).toFixed(2)}s`;
</script>

<svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Flusso energetico in tempo reale">
  {#each links as l (l.id)}
    <path d={pathFor(l.node, l.dir)} class="track" />
    {#if l.power > 20}
      <path
        d={pathFor(l.node, l.dir)}
        class="flow"
        stroke={`var(${l.node.color})`}
        style:animation-duration={duration(l.power)}
      />
    {/if}
  {/each}
  <circle cx={C.x} cy={C.y} r="6" fill="var(--axis)" />

  {#each links as l (l.id)}
    {@const n = l.node}
    {@const v = values[l.id as keyof typeof values]}
    {@const side = l.id === 'pv' || l.id === 'battery'}
    {@const lx = side ? n.x + 40 : n.x}
    {@const anchor = side ? 'start' : 'middle'}
    {@const y0 = side ? n.y - 10 : n.y + 46}
    <g
      class="node-btn"
      role="button"
      tabindex="0"
      aria-label={`Grafico ${n.label}`}
      onclick={() => onnode(l.id as NodeId)}
      onkeydown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onnode(l.id as NodeId);
        }
      }}
    >
      <circle cx={n.x} cy={n.y} r="36" class="halo" style:fill={`var(${n.color})`} />
      <circle cx={n.x} cy={n.y} r="28" class="node" style:stroke={`var(${n.color})`} />
      <g style:color={`var(${n.color})`}>
        {#if l.id === 'battery' && soc !== null}
          <Icon name="battery" size={18} x={n.x - 9} y={n.y - 19} />
          <text x={n.x} y={n.y + 13} text-anchor="middle" class="big">{fmtPct(soc)}</text>
        {:else}
          <Icon name={NODE_ICON[l.id]} size={24} x={n.x - 12} y={n.y - 12} />
        {/if}
      </g>
      <text x={lx} y={y0} text-anchor={anchor} class="name">{n.label}</text>
      <text x={lx} y={y0 + 17} text-anchor={anchor} class="val">
        {v === null ? '—' : fmtPower(l.id === 'grid' || l.id === 'battery' ? Math.abs(v) : v)}
      </text>
      {#if l.sub && v !== null}
        <text x={lx} y={y0 + 32} text-anchor={anchor} class="sub">{l.sub}</text>
      {/if}
    </g>
  {/each}
</svg>

<style>
  svg {
    width: 100%;
    max-width: 420px;
    display: block;
    margin: 0 auto;
    overflow: visible;
  }
  .track {
    stroke: var(--grid);
    stroke-width: 2;
    fill: none;
  }
  .flow {
    fill: none;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-dasharray: 2 10;
    animation: flow linear infinite;
  }
  @keyframes flow {
    to {
      stroke-dashoffset: -24;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .flow {
      animation: none;
    }
  }
  .name {
    fill: var(--ink-2);
    font-size: 12px;
  }
  .val {
    fill: var(--ink);
    font-size: 15px;
    font-weight: 600;
  }
  .sub {
    fill: var(--ink-2);
    font-size: 11px;
  }
  .node {
    fill: var(--surface);
    stroke-width: 2;
  }
  .halo {
    opacity: 0.12;
    transition: opacity 0.15s ease;
  }
  .node-btn {
    cursor: pointer;
    outline: none;
  }
  .node-btn:hover .halo,
  .node-btn:focus-visible .halo {
    opacity: 0.28;
  }
  .node-btn:focus-visible .node {
    stroke-width: 3;
  }
  .big {
    fill: var(--ink);
    font-size: 14px;
    font-weight: 600;
  }
</style>

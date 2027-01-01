<script lang="ts" module>
  /**
   * Icone a tratto (24×24, stroke = currentColor). Disegnate per kilowatto: una forma per ogni
   * tipo di dato, così si riconosce a colpo d'occhio senza leggere l'etichetta.
   */
  export const ICONS = {
    house: 'M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
    solarPanel: 'M5 4h14l2.5 10h-19zM3.8 9h16.4M9.6 4 9 14M14.4 4l.6 10M12 14v5M8 20h8',
    bolt: 'M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z',
    battery: 'M3 7.5h15a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 15V9A1.5 1.5 0 0 1 3 7.5zM22.5 10.5v3M5 10.5v3M8 10.5v3',
    batteryIn: 'M3 7.5h15a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 15V9A1.5 1.5 0 0 1 3 7.5zM22.5 10.5v3M11 9.5l-2.5 3h3l-2 3',
    batteryOut: 'M3 7.5h15a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 15V9A1.5 1.5 0 0 1 3 7.5zM22.5 10.5v3M7 12h7',
    washer: 'M5.5 2.5h13a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5zM4 7h16M7.5 4.8h.01M10 4.8h.01M12 9.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM9.5 14.5c1-.8 2-.8 3 0s2 .8 3 0',
    heatpump: 'M3.5 4.5h17a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1zM10 7a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM10 11.5V8.2M10 11.5l2.9 1.6M10 11.5l-2.9 1.6M17.5 8h1.5M17.5 11h1.5M17.5 14h1.5M5 21h14',
    plug: 'M9 2.5v5M15 2.5v5M6 7.5h12v3.5a6 6 0 0 1-12 0zM12 17v4.5',
    flame: 'M12 21.5a6.5 6.5 0 0 0 6.5-6.5c0-4.5-4-6.5-4.5-11-2.5 2-4 4-4 6.5-1-1-1.5-2-1.5-3C6.5 9.5 5.5 12 5.5 15a6.5 6.5 0 0 0 6.5 6.5z',
    cooktop: 'M3.5 3.5h17v17h-17zM8.5 6.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM15.5 12.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM15.5 6.5h.01M8.5 15h.01',
    oven: 'M4.5 3h15A1.5 1.5 0 0 1 21 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5v-15A1.5 1.5 0 0 1 4.5 3zM3 8h18M7 5.5h.01M10 5.5h.01M6.5 11h11v6.5h-11zM9 14h6',
    fridge: 'M6.5 2.5h11A1.5 1.5 0 0 1 19 4v16a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1.5-1.5zM5 9.5h14M8.5 5.5v2M8.5 12.5v3.5',
    bulb: 'M9 18h6M10 21.5h4M12 2.5a6.5 6.5 0 0 0-3.8 11.8c.5.4.8 1 .8 1.6V16h6v-.1c0-.6.3-1.2.8-1.6A6.5 6.5 0 0 0 12 2.5z',
    tv: 'M4 4.5h16A1.5 1.5 0 0 1 21.5 6v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V6A1.5 1.5 0 0 1 4 4.5zM8 20.5h8',
    more: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19zM7.5 12h.01M12 12h.01M16.5 12h.01',
    thermometer: 'M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM12 9v8',
    droplet: 'M12 3s-6.5 6.8-6.5 11.2a6.5 6.5 0 0 0 13 0C18.5 9.8 12 3 12 3z',
    sun: 'M12 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM12 1.5v2.5M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8',
    wind: 'M2.5 8.5h11a3 3 0 1 0-3-3M2.5 12.5h16a3 3 0 1 1-3 3M2.5 16.5h7',
    compass: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19zM15.5 8.5l-2 5-5 2 2-5z',
    rain: 'M17 14.5H7.5a4 4 0 1 1 .8-7.9 5.5 5.5 0 0 1 10.4 1.6A3.2 3.2 0 0 1 17 14.5zM8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3',
    gauge: 'M7 3h10M8 3v14.5a4 4 0 0 0 8 0V3M8 11h8M8 7h2.5M8 15h2.5',
    arrowUp: 'M12 20V5M5.5 11.5 12 5l6.5 6.5',
    arrowDown: 'M12 4v15M5.5 12.5 12 19l6.5-6.5',
    loop: 'M4 12a8 8 0 0 1 13.7-5.6M20 3.5v4h-4M20 12a8 8 0 0 1-13.7 5.6M4 20.5v-4h4',
    leaf: 'M5 19C5 10 10.5 4.5 20 4.5 20 14 14 19.5 5 19.5zM5 19.5l8-8',
    bed: 'M2.5 19.5V6M2.5 15h19v4.5M21.5 15v-2.5a3 3 0 0 0-3-3H11V15M6.5 9.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
    cloudSun: 'M16.5 20H8a3.5 3.5 0 1 1 .7-6.9 4.8 4.8 0 0 1 9 1.2 2.9 2.9 0 0 1-1.2 5.7zM10 3v1.5M4.5 5.5l1 1M15.5 5.5l-1 1M3 10.5h1.5M7.5 10.2a3 3 0 0 1 5.4-1.8',
  } as const;

  export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
  interface Props {
    name: IconName;
    size?: number;
    /** Posizione quando l'icona è annidata in un altro SVG. */
    x?: number;
    y?: number;
    strokeWidth?: number;
  }
  let { name, size = 18, x, y, strokeWidth = 1.75 }: Props = $props();
</script>

<svg
  {x}
  {y}
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  class="icon"
>
  <path d={ICONS[name]} />
</svg>

<style>
  .icon {
    flex: none;
    display: block;
  }
</style>

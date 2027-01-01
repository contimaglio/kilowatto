<script lang="ts">
  /**
   * Riquadro "Ambiente" della vista Ora: camera (Shelly H&T), piani (termostati Vimar) e stazione meteo (Regione Toscana).
   * I valori più vecchi di 3 ore vengono mostrati come mancanti.
   */
  import Icon, { type IconName } from './Icon.svelte';
  import { openDrill } from '../lib/drill.svelte';
  import { app, findKey, floors, lv } from '../lib/live.svelte';
  import { ago, fmtNum, fmtTime, fmtValue } from '../lib/format';

  interface Props {
    /** Pioggia da mezzanotte (mm), calcolata dalla vista con la serie oraria. */
    rainToday: number | null;
  }
  let { rainToday }: Props = $props();

  const MAX_AGE = 3 * 3600_000;
  const val = (key: string | undefined) => (key ? (lv(key, MAX_AGE)?.v ?? null) : null);
  const time = (key: string | undefined) => (key ? (app.live?.values[key]?.t ?? null) : null);

  const htDevice = $derived(app.meta?.devices.find((d) => d.driver === 'shelly-gen1-ht'));
  const meteoDevice = $derived(app.meta?.devices.find((d) => d.driver === 'toscana-cfr'));
  const floorList = $derived(floors());
  const k = $derived({
    inT: findKey('shelly-gen1-ht', 'temperature'),
    inH: findKey('shelly-gen1-ht', 'humidity'),
    outT: findKey('toscana-cfr', 'outdoor_temp'),
    outH: findKey('toscana-cfr', 'outdoor_humidity'),
    rad: findKey('toscana-cfr', 'solar_radiation'),
    wind: findKey('toscana-cfr', 'wind_speed'),
    dir: findKey('toscana-cfr', 'wind_dir'),
    rain: findKey('toscana-cfr', 'rain'),
  });

  /** Colori come nella vista Clima: camera = casa, esterno = arancio. */
  function show(key: string | undefined, title: string, icon: IconName, color: string): void {
    if (key) openDrill({ title, icon, metrics: [{ key, color }] });
  }

  const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const compass = (deg: number) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;

  const wind = $derived(val(k.wind));
  const dir = $derived(val(k.dir));
  // Ora dell'osservazione della stazione: ogni sensore ha il suo timestamp, si mostra quello della temperatura.
  const stationTime = $derived(time(k.outT));
</script>

<section class="card env">
  {#if htDevice}
    <div class="group">
      <div class="group-head">
        <span class="badge-icon"><Icon name="bed" size={18} /></span>
        <h2>{htDevice.name}</h2>
        <span class="muted small when">{ago(time(k.inT))}</span>
      </div>
      <div class="pair">
        <button type="button" class="reading" onclick={() => show(k.inT, `Temperatura · ${htDevice.name}`, 'thermometer', '--c-house')}>
          <Icon name="thermometer" size={20} />
          <span class="value">{fmtValue(val(k.inT), '°C')}</span>
        </button>
        <button type="button" class="reading" onclick={() => show(k.inH, `Umidità · ${htDevice.name}`, 'droplet', '--c-house')}>
          <Icon name="droplet" size={20} />
          <span class="value">{fmtValue(val(k.inH), '%')}</span>
        </button>
      </div>
    </div>
  {/if}

  {#if floorList.length}
    <div class="group">
      <div class="group-head">
        <span class="badge-icon"><Icon name="house" size={18} /></span>
        <h2>Piani</h2>
        <span class="muted small when">{ago(time(floorList[0]?.key))}</span>
      </div>
      <div class="pair">
        {#each floorList as f (f.code)}
          <button type="button" class="reading floor" onclick={() => show(f.key, `Temperatura · ${f.name}`, 'thermometer', f.color)}>
            <span class="small">{f.name}</span>
            <span class="value">{fmtValue(val(f.key), '°C')}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if meteoDevice}
    <div class="group">
      <div class="group-head">
        <span class="badge-icon"><Icon name="cloudSun" size={18} /></span>
        <h2>Esterno</h2>
        <span class="muted small when">{stationTime ? `alle ${fmtTime(stationTime)}` : '—'}</span>
      </div>
      <div class="pair">
        <button type="button" class="reading" onclick={() => show(k.outT, 'Temperatura esterna', 'thermometer', '--c-grid')}>
          <Icon name="thermometer" size={20} />
          <span class="value">{fmtValue(val(k.outT), '°C')}</span>
        </button>
        <button type="button" class="reading" onclick={() => show(k.outH, 'Umidità esterna', 'droplet', '--c-grid')}>
          <Icon name="droplet" size={20} />
          <span class="value">{fmtValue(val(k.outH), '%')}</span>
        </button>
      </div>

      <ul class="rows">
        <li><button type="button" onclick={() => show(k.rad, 'Radiazione solare', 'sun', '--c-pv')}>
          <Icon name="sun" />
          <span class="name">Radiazione solare</span>
          <span class="v">{fmtValue(val(k.rad), 'W/m²')}</span>
        </button></li>
        <li><button type="button" onclick={() => show(k.wind, 'Vento', 'wind', '--c-battery')}>
          <Icon name="wind" />
          <span class="name">Vento</span>
          <span class="v">
            {#if wind === null}—{:else}{fmtNum(wind)} m/s <span class="muted">· {fmtNum(wind * 3.6, 0)} km/h</span>{/if}
          </span>
        </button></li>
        <li><button type="button" onclick={() => show(k.dir, 'Direzione del vento', 'compass', '--c-battery')}>
          <Icon name="compass" />
          <span class="name">Direzione</span>
          <span class="v">
            {#if dir === null || wind === null || wind <= 0.2}
              —
            {:else}
              <span class="dir">
                <!-- la freccia indica dove va il vento; la sigla da dove proviene -->
                <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" style:transform={`rotate(${dir + 180}deg)`}>
                  <path d="M6 1 L9.5 10 L6 8 L2.5 10 Z" />
                </svg>
                da {compass(dir)} <span class="muted">· {fmtNum(dir, 0)}°</span>
              </span>
            {/if}
          </span>
        </button></li>
        <li><button type="button" onclick={() => show(k.rain, 'Pioggia', 'rain', '--c-house')}>
          <Icon name="rain" />
          <span class="name">Pioggia 15 min</span>
          <span class="v">{fmtValue(val(k.rain), 'mm')}</span>
        </button></li>
        <li><button type="button" onclick={() => show(k.rain, 'Pioggia', 'gauge', '--c-house')}>
          <Icon name="gauge" />
          <span class="name">Pioggia oggi</span>
          <span class="v">{rainToday === null ? '—' : `${fmtNum(rainToday)} mm`}</span>
        </button></li>
      </ul>
    </div>
  {/if}
</section>

<style>
  .env {
    display: grid;
    gap: 16px;
    padding: 16px;
  }
  .group + .group {
    padding-top: 16px;
    border-top: 1px solid var(--ring);
  }
  .group-head {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  .when {
    margin-left: auto;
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
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  button {
    font: inherit;
    border: 0;
    cursor: pointer;
    text-align: left;
  }
  button:focus-visible {
    outline: 2px solid var(--c-house);
    outline-offset: 2px;
  }
  .reading {
    transition: background 0.15s ease;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--wash);
    color: var(--ink-2);
    min-width: 0;
  }
  .floor {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }
  .value {
    font-size: 1.35rem;
    font-weight: 650;
    letter-spacing: -0.01em;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .rows {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .reading:hover {
    background: color-mix(in srgb, var(--ink) 9%, transparent);
  }
  .rows li + li {
    border-top: 1px solid var(--grid);
  }
  .rows button {
    width: 100%;
    background: none;
    border-radius: 8px;
    display: grid;
    grid-template-columns: 20px 1fr auto;
    align-items: center;
    gap: 10px;
    padding: 7px 4px;
    color: var(--ink-2);
    font-size: 0.9rem;
    transition: background 0.15s ease;
  }
  .rows button:hover {
    background: var(--wash);
  }
  .v {
    color: var(--ink);
    font-weight: 500;
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .dir {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .dir svg {
    fill: currentColor;
  }
</style>

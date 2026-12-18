/** Stato globale: metadati e dati in tempo reale via SSE (/api/stream). */
import { api, type Live, type LiveValue, type Meta } from './api';

export const app = $state<{ live: Live | null; meta: Meta | null; connected: boolean; error: string | null }>({
  live: null,
  meta: null,
  connected: false,
  error: null,
});

let source: EventSource | null = null;

export async function startApp(): Promise<void> {
  try {
    app.meta = await api.meta();
  } catch (err) {
    app.error = (err as Error).message;
  }
  connect();
}

function connect(): void {
  source?.close();
  source = new EventSource('/api/stream');
  source.addEventListener('live', (e) => {
    app.live = JSON.parse((e as MessageEvent<string>).data) as Live;
    app.connected = true;
    app.error = null;
  });
  source.onerror = () => {
    app.connected = false;
    // EventSource riprova da solo (retry: 5000 inviato dal server)
  };
}

/** Valore live di una metrica dell'inverter (o di un altro dispositivo, con chiave completa). */
export function lv(key: string, maxAgeMs = 120_000): LiveValue | undefined {
  const v = app.live?.values[key];
  if (!v || !app.live) return undefined;
  return app.live.t - v.t <= maxAgeMs ? v : undefined;
}

export function inv(code: string): string {
  return `${app.meta?.inverter ?? 'inverter'}.${code}`;
}

/** Prima metrica che corrisponde a device driver + codice (es. H&T temperatura). */
export function findKey(driver: string, code: string): string | undefined {
  const meta = app.meta;
  if (!meta) return undefined;
  const dev = meta.devices.find((d) => d.driver === driver);
  return dev ? `${dev.code}.${code}` : undefined;
}

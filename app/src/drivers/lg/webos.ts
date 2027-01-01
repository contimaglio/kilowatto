/**
 * Canale locale delle TV LG webOS (SSAP): WebSocket sulla porta 3000, messaggi JSON.
 * Protocollo non documentato da LG per questo uso, lo stesso usato da Home Assistant.
 * Si chiedono solo permessi di lettura, nessun comando.
 */

/** La parte di WebSocket che serve, sostituibile nei test. */
export interface TvSocket {
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}
export type SocketFactory = (url: string) => TvSocket;

const defaultSocket: SocketFactory = (url) => new WebSocket(url) as unknown as TvSocket;

/** La TV non si raggiunge: spenta, oppure fuori dalla rete. */
export class TvUnreachable extends Error {}
/** La TV non riconosce la chiave: serve un nuovo abbinamento. */
export class TvKeyRejected extends Error {}

interface Message {
  type?: string;
  id?: string;
  error?: string;
  payload?: Record<string, unknown>;
}

/** Solo letture. Cambiare l'elenco può richiedere un nuovo abbinamento. */
export const PERMISSIONS = [
  'READ_POWER_STATE',
  'READ_APP_STATUS',
  'READ_RUNNING_APPS',
  'READ_INSTALLED_APPS',
  'READ_CURRENT_CHANNEL',
  'READ_TV_CHANNEL_LIST',
  'READ_INPUT_DEVICE_LIST',
  'READ_NETWORK_STATE',
  'READ_COUNTRY_INFO',
  'READ_SETTINGS',
  'READ_TV_CURRENT_TIME',
  'READ_UPDATE_INFO',
];

const register = (key: string) =>
  JSON.stringify({
    type: 'register',
    id: 'register',
    payload: {
      pairingType: 'PROMPT',
      ...(key ? { 'client-key': key } : {}),
      manifest: { manifestVersion: 1, appVersion: '1.0', permissions: PERMISSIONS },
    },
  });

/** Apre il canale, passa i messaggi a `handle` e lo chiude appena c'è un esito. */
function session<T>(
  host: string,
  key: string,
  timeoutMs: number,
  socket: SocketFactory,
  handle: (msg: Message, send: (data: string) => void, done: (value: T) => void) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const ws = socket(`ws://${host}:3000`);
    let opened = false;
    let settled = false;
    const finish = (end: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* già chiuso */
      }
      end();
    };
    const lost = (reason: string) =>
      finish(() => reject(opened ? new Error(reason) : new TvUnreachable(reason)));
    const timer = setTimeout(() => lost(opened ? 'la TV non ha risposto in tempo' : 'TV non raggiungibile'), timeoutMs);
    ws.onopen = () => {
      opened = true;
      ws.send(register(key));
    };
    ws.onerror = () => lost('connessione con la TV interrotta');
    ws.onclose = () => lost('connessione chiusa dalla TV');
    ws.onmessage = (e) => {
      try {
        handle(JSON.parse(String(e.data)) as Message, (d) => ws.send(d), (v) => finish(() => resolve(v)));
      } catch (err) {
        finish(() => reject(err as Error));
      }
    };
  });
}

/**
 * true se la TV è accesa, cioè se c'è un'app (o un ingresso) in primo piano; in standby il campo è vuoto.
 * È il ripiego usato da Home Assistant: getPowerState è negato (401) con i soli permessi di lettura.
 * Il nome dell'app si scarta qui: non va salvato né scritto nei log.
 */
export function readTvOn(host: string, key: string, timeoutMs: number, socket: SocketFactory = defaultSocket): Promise<boolean> {
  return session<boolean>(host, key, timeoutMs, socket, (msg, send, done) => {
    if (msg.id === 'register') {
      if (msg.type === 'registered') {
        send(JSON.stringify({ type: 'request', id: 'foreground', uri: 'ssap://com.webos.applicationManager/getForegroundAppInfo' }));
      } else {
        // Errore, oppure richiesta di conferma sullo schermo: in entrambi i casi la chiave non vale.
        throw new TvKeyRejected('abbinamento non riconosciuto dalla TV: ripetere tv-pair');
      }
    } else if (msg.id === 'foreground') {
      const app = msg.payload?.appId;
      if (msg.type === 'error' || typeof app !== 'string') throw new Error(msg.error ?? "risposta senza l'app in primo piano");
      done(app !== '');
    }
  });
}

/** Abbinamento: sullo schermo compare una richiesta da accettare con il telecomando. Restituisce la chiave. */
export function pair(host: string, timeoutMs = 60_000, socket: SocketFactory = defaultSocket): Promise<string> {
  return session<string>(host, '', timeoutMs, socket, (msg, _send, done) => {
    if (msg.id !== 'register') return;
    if (msg.type === 'error') throw new Error(msg.error ?? 'abbinamento rifiutato');
    const key = msg.payload?.['client-key'];
    if (msg.type === 'registered' && typeof key === 'string') done(key);
  });
}

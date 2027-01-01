/**
 * Sessione WebSocket con un termostato attraverso il cloud Vimar: apertura, ricerca della zona
 * clima, letture, comandi e notifiche dei cambi di stato.
 */
import { randomBytes } from 'node:crypto';

const WS_URL = 'wss://prod.vimar.cloud/wssmqtt/deviceproxy';
const KEEPALIVE_MS = 25_000;
const REQUEST_TIMEOUT_MS = 15_000;

export type Status = Record<string, string>;

/** La parte di WebSocket che serve, sostituibile nei test. */
export interface Socket {
  onopen: ((ev: never) => unknown) | null;
  onclose: ((ev: never) => unknown) | null;
  onerror: ((ev: never) => unknown) | null;
  onmessage: ((ev: never) => unknown) | null;
  send(data: string): void;
  close(): void;
}
export type SocketFactory = (url: string) => Socket;

interface StatusItem {
  idsf?: number;
  sstype?: string;
  sf?: StatusItem[];
  elements?: Array<{ sfetype?: string; value?: unknown }>;
}
interface Message {
  type?: string;
  function?: string;
  msgid?: string | number;
  error?: number;
  result?: unknown;
  args?: unknown;
}
interface Pending {
  resolve: (result: unknown[]) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface SessionOptions {
  duid: string;
  token: string;
  email: string;
  /** Stati da leggere e seguire (SFE_State_…). */
  states: readonly string[];
  onStatus: (s: Status) => void;
  socket?: SocketFactory;
}

export class VimarSession {
  /** Si risolve quando la connessione è chiusa, da una parte o dall'altra. */
  readonly closed: Promise<void>;
  private markClosed!: () => void;
  private readonly ws: Socket;
  private readonly source = randomBytes(8).toString('hex');
  private sessionToken = randomBytes(9).toString('base64url');
  private msgid = 9;
  private zone = 0;
  private done = false;
  private keepalive: NodeJS.Timeout | null = null;
  private readonly pending = new Map<string, Pending>();

  private constructor(private readonly opts: SessionOptions) {
    this.closed = new Promise((resolve) => (this.markClosed = resolve));
    const url = `${WS_URL}?${new URLSearchParams({ duid: opts.duid, access_token: opts.token })}`;
    this.ws = (opts.socket ?? ((u) => new WebSocket(u) as unknown as Socket))(url);
    this.ws.onmessage = (ev) => this.receive((ev as { data: unknown }).data);
    this.ws.onclose = () => this.end();
    this.ws.onerror = () => this.end();
  }

  static async open(opts: SessionOptions): Promise<VimarSession> {
    const s = new VimarSession(opts);
    try {
      await s.attach();
      return s;
    } catch (err) {
      s.close();
      throw err;
    }
  }

  private async attach(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('il cloud Vimar non risponde')), REQUEST_TIMEOUT_MS);
      this.ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      void this.closed.then(() => {
        clearTimeout(timer);
        reject(new Error('connessione al cloud Vimar rifiutata'));
      });
    });
    const payload = JSON.parse(Buffer.from(this.opts.token.split('.')[1] ?? '', 'base64url').toString()) as { sub?: string };
    const [info] = (await this.request('attach', [
      {
        credential: { username: this.opts.email, useruid: payload.sub ?? '', password: 'NOPWD' },
        clientinfo: { manufacturertag: 'Vimar', clienttag: 'userapp', sfmodelversion: '1.0.0', lang: 'it', protocolversion: '2.4' },
        communication: { ipaddress: '' },
      },
    ])) as Array<{ token?: string }>;
    if (!info?.token) throw new Error('sessione non aperta dal cloud Vimar');
    this.sessionToken = info.token;
    const found = (await this.request('sfdiscovery', [{ sfcategory: 'Plant' }])) as StatusItem[];
    const zone = found.flatMap((r) => r.sf ?? [r]).find((sf) => sf.sstype === 'SS_Clima_Zone')?.idsf;
    if (typeof zone !== 'number') throw new Error('nessuna zona clima nel dispositivo');
    this.zone = zone;
    await this.request('register', [{ idsf: zone, sfetype: this.opts.states }]);
    this.keepalive = setInterval(() => void this.request('keepalive', []).catch(() => this.close()), KEEPALIVE_MS);
  }

  /** Legge gli stati: arrivano anche a onStatus. */
  async refresh(): Promise<void> {
    this.deliver(await this.request('getstatus', [{ idsf: this.zone, sfetype: this.opts.states }]));
  }

  async command(sfetype: string, value: string): Promise<void> {
    await this.request('doaction', [{ idsf: this.zone, sfetype, value }]);
  }

  close(): void {
    this.ws.close();
    this.end();
  }

  private request(fn: string, args: unknown[]): Promise<unknown[]> {
    if (this.done) return Promise.reject(new Error('connessione al cloud Vimar chiusa'));
    const msgid = String(this.msgid++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(msgid);
        reject(new Error(`il cloud Vimar non risponde (${fn})`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(msgid, { resolve, reject, timer });
      this.ws.send(
        JSON.stringify({ type: 'request', function: fn, source: this.source, target: this.opts.duid, token: this.sessionToken, msgid, args, params: [] }),
      );
    });
  }

  private receive(data: unknown): void {
    let msg: Message;
    try {
      msg = JSON.parse(String(data)) as Message;
    } catch {
      return;
    }
    if (msg?.type === 'request' && msg.function === 'changestatus') return this.deliver(msg.args);
    if (msg?.type !== 'response') return;
    const p = this.pending.get(String(msg.msgid));
    if (!p) return;
    this.pending.delete(String(msg.msgid));
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(`richiesta ${msg.function} rifiutata (errore ${msg.error})`));
    else p.resolve(Array.isArray(msg.result) ? msg.result : []);
  }

  private deliver(items: unknown): void {
    if (!Array.isArray(items)) return;
    const status: Status = {};
    for (const it of items as StatusItem[]) {
      if (it?.idsf !== this.zone) continue;
      for (const e of it.elements ?? []) if (e.sfetype && e.value != null) status[e.sfetype] = String(e.value);
    }
    if (Object.keys(status).length) this.opts.onStatus(status);
  }

  private end(): void {
    if (this.done) return;
    this.done = true;
    if (this.keepalive) clearInterval(this.keepalive);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('connessione al cloud Vimar chiusa'));
    }
    this.pending.clear();
    this.markClosed();
  }
}

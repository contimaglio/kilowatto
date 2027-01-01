/**
 * Accesso al cloud Vimar View con l'account MyVimar (spec §3.3c). API non ufficiale: il protocollo
 * è ricavato da github.com/ivhazu/ha-vimar-view (licenza MIT, (c) 2025 Andrea Baronchelli).
 *
 * Ogni login completo può generare un'email di "nuovo accesso": si fa una volta all'avvio, poi si
 * usa il refresh token. L'istanza è condivisa tra i termostati dello stesso account.
 */
import { createHash, randomBytes } from 'node:crypto';

const BASE = 'https://prod.vimar.cloud';
const OIDC = `${BASE}/auth/realms/vimaruser/protocol/openid-connect`;
const CLIENT_ID = 'mobile-user-view2';
const REDIRECT_URI = 'com.prova.app:/oauth2redirect/example-provide';
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 12;
/** Il token si rinnova un minuto prima della scadenza. */
const EXPIRY_MARGIN_MS = 60_000;
/** Attesa dopo un accesso rifiutato: niente tentativi a raffica con credenziali sbagliate. */
const REJECTED_WAIT_MS = 3600_000;

/** Accesso rifiutato: ripetere subito non serve. */
export class VimarAuthError extends Error {}

export type HttpFetch = (url: URL, init: RequestInit) => Promise<Response>;

interface Tokens {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}

const isRedirect = (res: Response) => res.status >= 300 && res.status < 400 && res.headers.has('location');

/** 5xx e 429 sono problemi del cloud, gli altri errori un rifiuto. */
function httpError(what: string, status: number): Error {
  const msg = `${what}: HTTP ${status}`;
  return status >= 500 || status === 429 ? new Error(msg) : new VimarAuthError(msg);
}

export class VimarAccount {
  private access: { token: string; expiresAt: number } | null = null;
  private refreshToken: string | null = null;
  private pending: Promise<string> | null = null;
  private rejected: { until: number; message: string } | null = null;
  private duids: Map<string, string> | null = null;

  constructor(
    readonly email: string,
    private readonly password: string,
    private readonly http: HttpFetch = (url, init) => fetch(url, init),
  ) {}

  /** Token valido; i termostati che lo chiedono insieme condividono lo stesso accesso. */
  async token(): Promise<string> {
    if (this.access && Date.now() < this.access.expiresAt - EXPIRY_MARGIN_MS) return this.access.token;
    this.pending ??= this.renew().finally(() => (this.pending = null));
    return this.pending;
  }

  /** Identificativo del termostato con questo nome nell'app View. */
  async duidOf(name: string): Promise<string> {
    const wanted = name.trim().toLowerCase();
    if (!this.duids?.has(wanted)) {
      const token = await this.token();
      const res = await this.request(`${BASE}/ngvcloud/user/associations`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`elenco dei termostati: HTTP ${res.status}`);
      const list = (await res.json()) as Array<{ duid?: string; displayname?: string }>;
      if (!Array.isArray(list)) throw new Error('elenco dei termostati: formato inatteso');
      this.duids = new Map(list.flatMap((d) => (d.duid && d.displayname ? [[d.displayname.trim().toLowerCase(), d.duid] as const] : [])));
    }
    const duid = this.duids.get(wanted);
    if (!duid) throw new Error(`termostato "${name}" non trovato nell'account (presenti: ${[...this.duids.keys()].join(', ') || 'nessuno'})`);
    return duid;
  }

  private async renew(): Promise<string> {
    if (!this.email || !this.password) throw new VimarAuthError('credenziali mancanti: imposta VIMAR_EMAIL e VIMAR_PASSWORD');
    if (this.refreshToken) {
      try {
        return this.keep(await this.requestTokens({ grant_type: 'refresh_token', refresh_token: this.refreshToken }));
      } catch (err) {
        // Un errore di rete non invalida il refresh token: niente login completo.
        if (!(err instanceof VimarAuthError)) throw err;
        this.refreshToken = null;
      }
    }
    if (this.rejected && Date.now() < this.rejected.until) throw new VimarAuthError(this.rejected.message);
    try {
      const token = this.keep(await this.login());
      this.rejected = null;
      return token;
    } catch (err) {
      if (err instanceof VimarAuthError) this.rejected = { until: Date.now() + REJECTED_WAIT_MS, message: err.message };
      throw err;
    }
  }

  private keep(t: Tokens): string {
    if (!t.access_token) throw new VimarAuthError('risposta senza token');
    this.access = { token: t.access_token, expiresAt: Date.now() + (t.expires_in ?? 300) * 1000 };
    if (t.refresh_token) this.refreshToken = t.refresh_token;
    return t.access_token;
  }

  private async requestTokens(params: Record<string, string>): Promise<Tokens> {
    const res = await this.request(`${OIDC}/token`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
    });
    if (!res.ok) throw httpError('richiesta del token', res.status);
    return (await res.json()) as Tokens;
  }

  /** Login OAuth2 con PKCE, come fa l'app: pagina di login, invio delle credenziali, codice, token. */
  private async login(): Promise<Tokens> {
    const jar = new Map<string, Map<string, string>>();
    const verifier = randomBytes(48).toString('base64url');
    let url = `${OIDC}/auth?${new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      scope: 'openid offline_access',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`;
    let init: RequestInit = {};
    let sent = false;
    for (let i = 0; i < 2 * MAX_REDIRECTS; i++) {
      const res = await this.request(url, init, jar);
      init = {};
      if (isRedirect(res)) {
        const next = res.headers.get('location')!;
        if (next.startsWith(REDIRECT_URI)) {
          const code = new URL(next).searchParams.get('code');
          if (!code) throw new VimarAuthError('accesso non autorizzato');
          return this.requestTokens({ grant_type: 'authorization_code', redirect_uri: REDIRECT_URI, code, code_verifier: verifier });
        }
        url = new URL(next, url).href;
        continue;
      }
      if (res.status !== 200) throw httpError('login', res.status);
      // Dopo l'invio delle credenziali una pagina al posto del reindirizzamento vuol dire rifiuto.
      if (sent) throw new VimarAuthError('accesso rifiutato: controlla email e password');
      const input = /<input[^>]*(?:id|name)="hash"[^>]*>/.exec(await res.text())?.[0];
      const hash = input && /value="([^"]+)"/.exec(input)?.[1];
      if (!hash) throw new VimarAuthError('pagina di login cambiata: campo "hash" assente');
      init = { method: 'POST', body: new URLSearchParams({ email: this.email, passw: this.password, hash }) };
      sent = true;
    }
    throw new Error('login: troppi reindirizzamenti');
  }

  /** fetch senza reindirizzamenti automatici, con i cookie del login e solo verso i domini Vimar. */
  private async request(url: string, init: RequestInit, jar?: Map<string, Map<string, string>>): Promise<Response> {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/(^|\.)vimar\.(cloud|com)$/.test(u.hostname)) {
      throw new VimarAuthError(`indirizzo inatteso: ${u.protocol}//${u.hostname}`);
    }
    const headers = new Headers(init.headers);
    headers.set('Accept-Language', 'it');
    const cookies = jar?.get(u.hostname) ?? new Map<string, string>();
    jar?.set(u.hostname, cookies);
    if (cookies.size) headers.set('Cookie', [...cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await this.http(u, { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(';', 1)[0]!;
      const i = pair.indexOf('=');
      cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return res;
  }
}

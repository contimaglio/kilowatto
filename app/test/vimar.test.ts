import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseFileConfig } from '../src/config.js';
import { VimarAccount, VimarAuthError } from '../src/drivers/vimar/account.js';
import type { Socket } from '../src/drivers/vimar/session.js';
import { CommandRefused, VimarThermostatDriver } from '../src/drivers/vimar/thermostat.js';
import { memoryStore } from './helpers.js';

const TOKEN = `x.${Buffer.from(JSON.stringify({ sub: 'utente' })).toString('base64url')}.x`;
const redirect = (location: string, cookie?: string) =>
  new Response(null, { status: 302, headers: { location, ...(cookie ? { 'set-cookie': cookie } : {}) } });

/** Cloud finto: login, token ed elenco dei termostati. */
function cloud(opts: { reject?: boolean; expiresIn?: number; refreshStatus?: number } = {}) {
  const calls: string[] = [];
  const http = vi.fn(async (url: URL, init: RequestInit) => {
    const body = init.body instanceof URLSearchParams ? init.body : null;
    if (url.pathname.endsWith('/auth')) return calls.push('auth'), redirect('https://oauth.vimar.com/login', 'sid=1; Path=/');
    if (url.hostname === 'oauth.vimar.com') {
      if (init.method !== 'POST') return new Response('<input type="hidden" name="hash" id="hash" value="h1">', { headers: { 'set-cookie': 'csrf=2' } });
      calls.push(`login ${body?.get('email')} ${body?.get('hash')} ${new Headers(init.headers).get('cookie')}`);
      return opts.reject ? new Response('errore') : redirect('com.prova.app:/oauth2redirect/example-provide?code=c1');
    }
    if (url.pathname.endsWith('/token')) {
      const grant = body?.get('grant_type') ?? '';
      calls.push(grant);
      if (grant === 'refresh_token' && opts.refreshStatus) return new Response('', { status: opts.refreshStatus });
      return Response.json({ access_token: TOKEN, refresh_token: 'r1', expires_in: opts.expiresIn ?? 3600 });
    }
    calls.push('associations');
    return Response.json([{ duid: 'D1', displayname: 'Piano Terra' }, { duid: 'D2', displayname: 'piano primo' }]);
  });
  return { http, calls };
}

afterEach(() => void vi.useRealTimers());

describe('VimarAccount', () => {
  it('login una sola volta, anche con richieste contemporanee; cookie e nome senza maiuscole', async () => {
    const { http, calls } = cloud();
    const acc = new VimarAccount('a@b.it', 'pw', http);
    expect(await Promise.all([acc.duidOf('piano terra'), acc.duidOf('Piano primo')])).toEqual(['D1', 'D2']);
    expect(calls.filter((c) => c.startsWith('login'))).toEqual(['login a@b.it h1 csrf=2']);
    await expect(acc.duidOf('mansarda')).rejects.toThrow(/mansarda.*piano terra, piano primo/);
  });

  it('token scaduto: refresh; se il cloud ha un guasto non rifà il login, se lo rifiuta sì', async () => {
    const ok = cloud({ expiresIn: 1 });
    const acc = new VimarAccount('a', 'b', ok.http);
    await acc.token();
    await acc.token();
    expect(ok.calls.slice(-1)).toEqual(['refresh_token']);

    const down = cloud({ expiresIn: 1, refreshStatus: 503 });
    const acc2 = new VimarAccount('a', 'b', down.http);
    await acc2.token();
    await expect(acc2.token()).rejects.toThrow(/503/);
    expect(down.calls.filter((c) => c === 'auth')).toHaveLength(1);

    const revoked = cloud({ expiresIn: 1, refreshStatus: 400 });
    const acc3 = new VimarAccount('a', 'b', revoked.http);
    await acc3.token();
    await acc3.token();
    expect(revoked.calls.filter((c) => c === 'auth')).toHaveLength(2);
  });

  it('credenziali rifiutate: nessun altro login per un\'ora; mancanti: nessuna richiesta', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { http, calls } = cloud({ reject: true });
    const acc = new VimarAccount('a', 'b', http);
    await expect(acc.token()).rejects.toThrow(VimarAuthError);
    await expect(acc.token()).rejects.toThrow(/controlla email/);
    expect(calls.filter((c) => c === 'auth')).toHaveLength(1);
    vi.setSystemTime(Date.now() + 3601_000);
    await expect(acc.token()).rejects.toThrow(VimarAuthError);
    expect(calls.filter((c) => c === 'auth')).toHaveLength(2);

    const none = cloud();
    await expect(new VimarAccount('', '', none.http).token()).rejects.toThrow(/credenziali mancanti/);
    expect(none.http).not.toHaveBeenCalled();
  });

  it('non segue reindirizzamenti fuori dai domini Vimar', async () => {
    const http = vi.fn(async () => redirect('https://vimar.com.esempio.it/login'));
    await expect(new VimarAccount('a', 'b', http).token()).rejects.toThrow(/inatteso/);
    expect(http).toHaveBeenCalledTimes(1);
  });
});

/** Termostato finto: risponde come quello vero (lettura del 01/01/2027) e applica i comandi. */
class FakeThermostat implements Socket {
  onopen: Socket['onopen'] = null;
  onclose: Socket['onclose'] = null;
  onerror: Socket['onerror'] = null;
  onmessage: Socket['onmessage'] = null;
  commands: string[] = [];
  ignoreCommands = false;
  state: Record<string, string> = {
    AmbientTemperature: '19.9', AmbientSetpoint: '19.5', HVACMode: 'Auto', ChangeOverMode: 'Heating', OutStatus: 'Off', TimedManual: '120',
  };
  sessions = 0;
  open(): this {
    this.sessions++;
    queueMicrotask(() => this.onopen?.({} as never));
    return this;
  }
  private emit(msg: unknown): void {
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(msg) } as never));
  }
  item(keys = Object.keys(this.state)) {
    return { idsf: 7, sstype: 'SS_Clima_Zone', elements: keys.map((k) => ({ sfetype: `SFE_State_${k}`, value: this.state[k] })) };
  }
  push(changes: Record<string, string>): void {
    Object.assign(this.state, changes);
    this.emit({ type: 'request', function: 'changestatus', args: [this.item(Object.keys(changes))] });
  }
  send(data: string): void {
    const m = JSON.parse(data) as { function: string; msgid: string; args: Array<{ sfetype: string; value: string }> };
    let result: unknown[] = [];
    if (m.function === 'attach') result = [{ token: 's1' }];
    if (m.function === 'sfdiscovery') result = [{ idambient: 1, sf: [this.item()] }];
    if (m.function === 'getstatus') result = [this.item()];
    if (m.function === 'doaction') {
      const { sfetype, value } = m.args[0]!;
      this.commands.push(`${sfetype}=${value}`);
      if (!this.ignoreCommands) this.state[sfetype.replace('SFE_Cmd_', '')] = value;
    }
    this.emit({ type: 'response', function: m.function, msgid: m.msgid, error: 0, result });
  }
  close(): void {
    this.onclose?.({} as never);
  }
}

const file = parseFileConfig(`
devices:
  - code: ground
    driver: vimar-thermostat
    name: Piano terra
    thermostat: piano terra
`);

async function connected() {
  const cfg = file.devices[0]!;
  if (cfg.driver !== 'vimar-thermostat') throw new Error('config di test');
  const account = new VimarAccount('a', 'b', cloud().http);
  const fake = new FakeThermostat();
  const make = (store: never) => new VimarThermostatDriver(cfg, store, file.alerts, account, () => fake.open(), 1);
  const store = memoryStore([make(null as never).registration()]);
  const driver = make(store as never);
  driver.start();
  await vi.waitFor(() => expect(driver.status().lastSuccess).not.toBeNull());
  return { fake, store, driver };
}

describe('VimarThermostatDriver', () => {
  it('legge temperatura, setpoint, modalità e richiesta; segue le notifiche', async () => {
    const { fake, store, driver } = await connected();
    expect(store.getLive('ground.temperature')?.v).toBe(19.9);
    expect(store.getLive('ground.setpoint')?.v).toBe(19.5);
    expect(store.getLive('ground.mode')).toMatchObject({ v: 1, label: 'Programma' });
    expect(store.getLive('ground.demand')).toMatchObject({ v: 0 });
    expect(store.infoSnapshot()['ground.thermostat']).toEqual({ season: 'heat', timedMinutes: 120, min: 15, max: 23 });
    fake.push({ OutStatus: 'Heat' });
    await vi.waitFor(() => expect(store.getLive('ground.demand')).toMatchObject({ v: 1, label: 'Chiede caldo' }));
    expect(store.getLive('ground.temperature')?.v).toBe(19.9);
    await driver.stop();
  });

  it('comanda solo a tempo, aspetta la conferma e torna al programma', async () => {
    const { fake, store, driver } = await connected();
    await driver.setTimed(20.5);
    expect(fake.commands).toEqual(['SFE_Cmd_HVACMode=Timed manual', 'SFE_Cmd_AmbientSetpoint=20.5']);
    expect(store.getLive('ground.setpoint')?.v).toBe(20.5);
    await driver.resumeProgram();
    expect(fake.commands.at(-1)).toBe('SFE_Cmd_HVACMode=Auto');
    fake.ignoreCommands = true;
    await expect(driver.setTimed(21)).rejects.toThrow(/non confermato/);
    await driver.stop();
  });

  it('connessione chiusa dal cloud: aspetta prima di riaprirla', async () => {
    const { fake, driver } = await connected();
    vi.useFakeTimers();
    fake.close();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(fake.sessions).toBe(1);
    await expect(driver.setTimed(20)).rejects.toThrow(/non collegato/);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fake.sessions).toBe(2);
    await driver.stop();
  });

  it('rifiuta temperature fuori limite e termostato spento, senza inviare comandi', async () => {
    const { fake, driver } = await connected();
    for (const t of [14.5, 23.5, 20.3, NaN]) await expect(driver.setTimed(t)).rejects.toThrow(CommandRefused);
    fake.state.HVACMode = 'Off';
    await expect(driver.setTimed(20)).rejects.toThrow(/Spento/);
    await expect(driver.resumeProgram()).rejects.toThrow(CommandRefused);
    expect(fake.commands).toEqual([]);
    await driver.stop();
    await expect(driver.setTimed(20)).rejects.toThrow(/non collegato/);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { parseFileConfig } from '../src/config.js';
import { appValue, LgTvDriver, type AppReader } from '../src/drivers/lg/driver.js';
import { pair, PERMISSIONS, readForegroundApp, TvKeyRejected, TvUnreachable, type TvSocket } from '../src/drivers/lg/webos.js';
import { pruneEvents } from '../src/db/retention.js';
import { memoryStore } from './helpers.js';

const cfg = parseFileConfig('devices:\n  - { code: tv, driver: lg-webos, name: TV, host: tv, key: abc }\n').devices[0]!;
if (cfg.driver !== 'lg-webos') throw new Error('config di test');

function setup(read: AppReader) {
  const store = memoryStore([new LgTvDriver(cfg as never, null as never).registration()]);
  return { store, driver: new LgTvDriver(cfg as never, store, read) };
}

/** TV finta: risponde a ogni messaggio ricevuto con quelli restituiti da `reply`. */
function fakeTv(reply: (msg: { id: string; payload?: Record<string, unknown> }) => unknown[]) {
  const sent: Array<{ id: string; payload?: Record<string, unknown> }> = [];
  const close = vi.fn();
  const factory = () => {
    const ws: TvSocket = {
      onopen: null, onmessage: null, onerror: null, onclose: null, close,
      send(data) {
        const msg = JSON.parse(data);
        sent.push(msg);
        for (const r of reply(msg)) queueMicrotask(() => ws.onmessage?.({ data: JSON.stringify(r) }));
      },
    };
    queueMicrotask(() => ws.onopen?.());
    return ws;
  };
  return { factory, sent, close };
}
const registered = { type: 'registered', id: 'register', payload: { 'client-key': 'nuova' } };
const prompt = { type: 'response', id: 'register', payload: { pairingType: 'PROMPT', returnValue: true } };

describe('canale webOS', () => {
  const answering = (r: object) => fakeTv((m) => (m.id === 'register' ? [registered] : [{ id: 'foreground', type: 'response', ...r }]));

  it('si registra con la chiave, legge lo stato e chiude; solo permessi di lettura', async () => {
    const tv = answering({ payload: { appId: 'com.webos.app.hdmi1' } });
    expect(await readForegroundApp('tv', 'abc', 1000, tv.factory)).toBe('com.webos.app.hdmi1');
    expect(tv.sent[0]!.payload).toMatchObject({ 'client-key': 'abc' });
    expect(PERMISSIONS.every((p) => p.startsWith('READ_'))).toBe(true);
    expect(tv.close).toHaveBeenCalledOnce();
  });

  it('nessuna app in primo piano = standby; una risposta non valida è un errore', async () => {
    expect(await readForegroundApp('tv', 'abc', 1000, answering({ payload: { appId: '' } }).factory)).toBe('');
    await expect(readForegroundApp('tv', 'abc', 1000, answering({ payload: {} }).factory)).rejects.toThrow(/primo piano/);
    await expect(readForegroundApp('tv', 'abc', 1000, answering({ type: 'error', error: '401 insufficient permissions' }).factory)).rejects.toThrow(/401/);
  });

  it('chiave non riconosciuta: non aspetta la conferma sullo schermo', async () => {
    const tv = fakeTv(() => [prompt]);
    await expect(readForegroundApp('tv', 'vecchia', 1000, tv.factory)).rejects.toBeInstanceOf(TvKeyRejected);
    expect(tv.close).toHaveBeenCalledOnce();
  });

  it('distingue la TV non raggiungibile da quella che non risponde', async () => {
    const dead = () => ({ onopen: null, onmessage: null, onerror: null, onclose: null, send() {}, close() {} });
    await expect(readForegroundApp('tv', 'abc', 10, dead)).rejects.toBeInstanceOf(TvUnreachable);
    const mute = readForegroundApp('tv', 'abc', 10, fakeTv(() => []).factory);
    await expect(mute).rejects.toThrow(/in tempo/);
    await expect(mute).rejects.not.toBeInstanceOf(TvUnreachable);
  });

  it('abbinamento: aspetta la conferma e restituisce la chiave; un rifiuto è un errore', async () => {
    const tv = fakeTv(() => [prompt, registered]);
    expect(await pair('tv', 1000, tv.factory)).toBe('nuova');
    expect(tv.sent[0]!.payload).not.toHaveProperty('client-key');
    const no = fakeTv(() => [prompt, { type: 'error', id: 'register', error: '403 User denied access' }]);
    await expect(pair('tv', 1000, no.factory)).rejects.toThrow(/403/);
  });
});

describe('LgTvDriver', () => {
  it('un evento solo quando cambia lo stato o l\'app', async () => {
    let app = 'netflix';
    const { store, driver } = setup(async () => app);
    await driver.poll(1000);
    expect(store.getLive('tv.on')).toMatchObject({ v: 1, label: 'Accesa' });
    expect(store.getLive('tv.app')).toMatchObject({ v: appValue('netflix'), label: 'netflix' });
    await driver.poll(2000);
    expect(store.pendingCount()).toBe(2);
    app = 'youtube.leanback.v4';
    await driver.poll(3000);
    expect(store.pendingCount()).toBe(3); // cambia solo l'app
    expect(store.getLive('tv.app')?.label).toBe('youtube.leanback.v4');
    app = '';
    await driver.poll(4000);
    expect(store.getLive('tv.on')).toMatchObject({ v: 0, label: 'Spenta' });
    expect(store.getLive('tv.app')).toMatchObject({ v: 0, label: 'Nessuna' });
  });

  it('il valore di un\'app è stabile e sta in un intero a 32 bit con segno', () => {
    for (const a of ['netflix', 'com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'è']) {
      expect(appValue(a)).toBe(appValue(a));
      expect(appValue(a)).toBeGreaterThan(0);
      expect(appValue(a)).toBeLessThanOrEqual(2 ** 31 - 1);
    }
    expect(appValue('com.webos.app.hdmi1')).not.toBe(appValue('com.webos.app.hdmi2'));
  });

  it('spenta dopo due letture a vuoto, con l\'ora della prima; una sola non conta', async () => {
    const down = new TvUnreachable('giù');
    const read = vi.fn<AppReader>().mockResolvedValueOnce('netflix').mockRejectedValueOnce(down).mockResolvedValueOnce('netflix').mockRejectedValue(down);
    const { store, driver } = setup(read);
    for (const t of [1000, 2000, 3000]) await driver.poll(t);
    expect(store.pendingCount()).toBe(2);
    await driver.poll(4000);
    expect(store.getLive('tv.on')?.v).toBe(1);
    await driver.poll(5000);
    expect(store.getLive('tv.on')).toMatchObject({ t: 4000, v: 0 });
    await driver.poll(6000);
    expect(store.getLive('tv.on')?.t).toBe(6000);
    expect(store.pendingCount()).toBe(4);
    expect(driver.status().lastError).toBeNull();
  });

  it('chiave rifiutata: nessuno stato e nuovo tentativo solo dopo un\'ora', async () => {
    const read = vi.fn<AppReader>().mockRejectedValue(new TvKeyRejected('chiave'));
    const { store, driver } = setup(read);
    await driver.poll(1000);
    await driver.poll(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(store.getLive('tv.on')).toBeUndefined();
    await driver.poll(3601_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('un errore di lettura non è una TV spenta', async () => {
    const { store, driver } = setup(async () => {
      throw new Error('401');
    });
    for (const t of [1000, 2000, 3000]) await driver.poll(t);
    expect(store.getLive('tv.on')).toBeUndefined();
    expect(driver.status().lastError).toMatch(/401/);
  });

  it('senza indirizzo o chiave non legge nulla', () => {
    const read = vi.fn<AppReader>();
    const store = memoryStore([]);
    const driver = new LgTvDriver({ ...cfg, key: '' } as never, store, read);
    driver.start();
    expect(driver.status().lastError).toMatch(/LG_TV_KEY/);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('pruneEvents', () => {
  it('cancella solo la metrica indicata; un errore del DB non blocca', async () => {
    const query = vi.fn().mockResolvedValueOnce({ rowCount: 2 }).mockRejectedValueOnce(new Error('giù'));
    await pruneEvents({ query } as never, 7, 30);
    expect(query).toHaveBeenCalledWith(expect.stringMatching(/DELETE FROM event WHERE metric_id = \$1 AND time </), [7, 30]);
    await expect(pruneEvents({ query } as never, 7, 30)).resolves.toBeUndefined();
  });
});

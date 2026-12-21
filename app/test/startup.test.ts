import { describe, expect, it } from 'vitest';
import { formatDuration, sendStartupNotice, startupMessage, type StartupInfo, type StartupNotifier } from '../src/alerts/startup.js';
import { TelegramNotifier } from '../src/alerts/telegram.js';

const TZ = 'Europe/Rome';
// 21/12/2026 17:42 ora italiana (UTC+1)
const START = Date.parse('2026-12-21T16:42:00Z');
const MIN = 60_000;

const info = (over: Partial<StartupInfo> = {}): StartupInfo => ({
  previous: { startedAt: START - 24 * 3600_000, stoppedAt: null },
  lastDataAt: START - 3 * 3600_000 - 10 * MIN,
  startsLastHour: 1,
  flushIntervalSec: 300,
  ...over,
});

describe('formatDuration', () => {
  it('minuti, ore, giorni', () => {
    expect(formatDuration(20_000)).toBe('meno di un minuto');
    expect(formatDuration(7 * MIN)).toBe('7 min');
    expect(formatDuration(190 * MIN)).toBe('3 h 10 min');
    expect(formatDuration(120 * MIN)).toBe('2 h');
    expect(formatDuration(50 * 3600_000)).toBe('2 giorni e 2 h');
  });
});

describe('startupMessage', () => {
  it('arresto improvviso: ultimo dato salvato e durata', () => {
    const text = startupMessage(info(), START, START + 20_000, TZ)!;
    expect(text).toContain('arresto improvviso');
    expect(text).toContain('Ultimo dato salvato alle 14:32');
    expect(text).toContain('entro i 5 min successivi');
    expect(text).toContain('Fermo per circa 3 h 10 min');
    expect(text).not.toContain('non era raggiungibile');
  });

  it('arresto ordinato: ora e durata', () => {
    const text = startupMessage(info({ previous: { startedAt: START - 86_400_000, stoppedAt: START - 2 * MIN } }), START, START, TZ)!;
    expect(text).toBe('🔄 kilowatto riavviato. Arresto ordinato alle 17:40, fermo per 2 min.');
  });

  it('giorno diverso: data esplicita', () => {
    const text = startupMessage(info({ lastDataAt: START - 20 * 3600_000 }), START, START, TZ)!;
    expect(text).toContain('Ultimo dato salvato il 20/12 alle 21:42');
  });

  it('primo avvio', () => {
    expect(startupMessage(info({ previous: null, lastDataAt: null }), START, START, TZ)).toBe('🔌 kilowatto avviato per la prima volta.');
  });

  it('invio in ritardo: riporta l\'ora di avvio', () => {
    const text = startupMessage(info(), START, START + 6 * MIN, TZ)!;
    expect(text).toContain('Avviato alle 17:42: il messaggio parte solo ora');
  });

  it('riavvii a ripetizione: un avviso al terzo, poi silenzio', () => {
    expect(startupMessage(info({ startsLastHour: 3 }), START, START, TZ)).toContain('3 volte nell\'ultima ora');
    expect(startupMessage(info({ startsLastHour: 4 }), START, START, TZ)).toBeNull();
  });

  it('orologio incoerente: niente durata negativa', () => {
    const text = startupMessage(info({ lastDataAt: START + 10 * MIN }), START, START, TZ)!;
    expect(text).not.toContain('Fermo per');
  });
});

describe('sendStartupNotice', () => {
  function fake(failures: Error[]): StartupNotifier & { sent: string[] } {
    const sent: string[] = [];
    return {
      configured: true,
      sent,
      async serverTime() {
        const e = failures.shift();
        if (e) throw e;
        return START + 30_000;
      },
      async sendOnce(text: string) {
        sent.push(text);
      },
    };
  }

  it('ripete con attese crescenti finché Telegram risponde; ora di avvio da Telegram − uptime', async () => {
    const n = fake([new Error('fetch failed'), new Error('fetch failed'), new Error('fetch failed')]);
    const waits: number[] = [];
    const ok = await sendStartupNotice(n, info(), {
      tz: TZ,
      uptimeMs: () => 30_000,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(ok).toBe(true);
    expect(waits).toEqual([10_000, 20_000, 40_000]);
    expect(n.sent).toHaveLength(1);
    expect(n.sent[0]).toContain('Fermo per circa 3 h 10 min');
  });

  it('errore 4xx: si ferma subito', async () => {
    const n = fake([new Error('HTTP 401: Unauthorized')]);
    let waits = 0;
    const ok = await sendStartupNotice(n, info(), { tz: TZ, uptimeMs: () => 0, sleep: async () => void waits++ });
    expect(ok).toBe(false);
    expect(waits).toBe(0);
  });

  it('interrotto dallo shutdown', async () => {
    const ctrl = new AbortController();
    const n = fake(Array.from({ length: 100 }, () => new Error('fetch failed')));
    const ok = await sendStartupNotice(n, info(), {
      tz: TZ,
      uptimeMs: () => 0,
      signal: ctrl.signal,
      sleep: async () => ctrl.abort(),
    });
    expect(ok).toBe(false);
    expect(n.sent).toHaveLength(0);
  });

  it('non configurato: nessun tentativo', async () => {
    const n = { ...fake([]), configured: false };
    expect(await sendStartupNotice(n, info(), { tz: TZ })).toBe(false);
  });
});

describe('TelegramNotifier.serverTime', () => {
  it('legge l\'header Date di getMe, senza esporre il token negli errori', async () => {
    const urls: string[] = [];
    const n = new TelegramNotifier('123:SEGRETO', '42', (async (url: string) => {
      urls.push(url);
      return new Response('{"ok":true}', { headers: { date: 'Mon, 21 Dec 2026 16:42:30 GMT' } });
    }) as typeof fetch);
    expect(await n.serverTime()).toBe(START + 30_000);
    expect(urls[0]).toMatch(/\/getMe$/);

    const failing = new TelegramNotifier('123:SEGRETO', '42', (async (url: string) => {
      throw new Error(`fetch failed: ${url}`);
    }) as typeof fetch);
    await expect(failing.serverTime()).rejects.toThrow(/\*\*\*/);
    await expect(failing.serverTime()).rejects.not.toThrow(/SEGRETO/);
  });
});

import { describe, expect, it } from 'vitest';
import { TelegramNotifier } from '../src/alerts/telegram.js';

const TOKEN = '123456:SEGRETO';

describe('TelegramNotifier.test', () => {
  it('non configurato: errore esplicito, nessuna chiamata', async () => {
    let calls = 0;
    const n = new TelegramNotifier(undefined, '42', (async () => {
      calls++;
      return new Response('{}');
    }) as typeof fetch);
    expect(await n.test()).toEqual({ ok: false, error: expect.stringMatching(/TELEGRAM_BOT_TOKEN/) });
    expect(calls).toBe(0);
  });

  it('riporta la descrizione di Telegram e invia una sola richiesta', async () => {
    const bodies: unknown[] = [];
    const n = new TelegramNotifier(TOKEN, '42', (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: false, description: 'Bad Request: chat not found' }), { status: 400 });
    }) as typeof fetch);
    expect(await n.test()).toEqual({ ok: false, error: 'HTTP 400: Bad Request: chat not found' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ chat_id: '42' });
  });

  it('non espone mai il token negli errori', async () => {
    const n = new TelegramNotifier(TOKEN, '42', (async (url: string) => {
      throw new Error(`fetch failed: ${url}`);
    }) as typeof fetch);
    const res = await n.test();
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain('SEGRETO');
  });

  it('successo', async () => {
    const n = new TelegramNotifier(TOKEN, '42', (async () => new Response('{"ok":true}')) as typeof fetch);
    expect(await n.test()).toEqual({ ok: true });
  });
});

/**
 * Invio di messaggi Telegram (Bot API) senza dipendenze. Se token o chat id mancano,
 * i messaggi vengono solo scritti nel log.
 */
import { createLogger } from '../logger.js';

const log = createLogger('telegram');

export interface Notifier {
  send(text: string): Promise<void>;
}

export type TestResult = { ok: true } | { ok: false; error: string };

export class TelegramNotifier implements Notifier {
  constructor(
    private readonly token: string | undefined,
    private readonly chatId: string | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!token || !chatId) log.warn('TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID mancanti: alert solo nel log');
  }

  get configured(): boolean {
    return Boolean(this.token && this.chatId);
  }

  /** Un solo invio; in caso di errore lancia un Error con la descrizione di Telegram (senza token). */
  async sendOnce(text: string): Promise<void> {
    try {
      const res = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: this.chatId, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return;
      let detail = '';
      try {
        detail = ((await res.json()) as { description?: string }).description ?? '';
      } catch {
        /* corpo non JSON */
      }
      throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    } catch (err) {
      throw this.masked(err);
    }
  }

  /**
   * Ora dei server di Telegram, dall'header Date della risposta a getMe (risoluzione 1 s).
   * Serve dove l'orologio del Pi può essere sbagliato: dopo un blackout non c'è un RTC.
   */
  async serverTime(): Promise<number> {
    try {
      const res = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/getMe`, {
        signal: AbortSignal.timeout(10_000),
      });
      const t = Date.parse(res.headers.get('date') ?? '');
      if (Number.isNaN(t)) throw new Error(`HTTP ${res.status}: header Date assente`);
      return t;
    } catch (err) {
      throw this.masked(err);
    }
  }

  private masked(err: unknown): Error {
    const msg = (err as Error)?.message ?? String(err);
    return new Error(this.token ? msg.split(this.token).join('***') : msg);
  }

  /** Messaggio di prova (dal menu Sistema o da riga di comando): un tentativo, esito esplicito. */
  async test(text = '✅ kilowatto: notifica di prova. Gli alert arriveranno in questa chat.'): Promise<TestResult> {
    if (!this.configured) return { ok: false, error: 'TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID non impostati in .env' };
    try {
      await this.sendOnce(text);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async send(text: string): Promise<void> {
    if (!this.configured) {
      log.warn(`[alert] ${text}`);
      return;
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.sendOnce(text);
        return;
      } catch (err) {
        if (attempt === 3) {
          log.warnThrottled('send', `invio fallito, messaggio perso: ${text}`, err);
          return;
        }
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
    }
  }
}

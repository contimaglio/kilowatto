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
  private async post(text: string): Promise<void> {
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
      const msg = (err as Error).message ?? String(err);
      throw new Error(this.token ? msg.split(this.token).join('***') : msg);
    }
  }

  /** Messaggio di prova (dal menu Sistema o da riga di comando): un tentativo, esito esplicito. */
  async test(text = '✅ kilowatto: notifica di prova. Gli alert arriveranno in questa chat.'): Promise<TestResult> {
    if (!this.configured) return { ok: false, error: 'TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID non impostati in .env' };
    try {
      await this.post(text);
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
        await this.post(text);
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

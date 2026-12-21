-- Avvii dell'applicazione, per la notifica Telegram all'avvio.
-- stopped_at viene scritto solo dall'arresto ordinato (SIGTERM/SIGINT): se resta NULL,
-- l'esecuzione è finita in modo improvviso (blackout, crash, kill).
CREATE TABLE app_run (
  id         serial      PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz
);

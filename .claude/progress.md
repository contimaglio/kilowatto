# Progress — kilowatto

## Fase 1: revisione specifiche
- [x] Valutazione di specs.md (errori e mancanze): piano approvato il 2026-12-18
- [x] Creare .claude/progress.md e .claude/decisions.md
- [x] Riscrivere specs.md integrando tutte le decisioni
- [x] Rilettura finale: ogni punto risolto o marcato TODO (riepilogo in specs.md §12)

## Fase 2: implementazione (iniziata il 2026-12-18)
- [x] 1. Scaffolding: git init, .gitignore, monorepo `app/` (backend) e `web/` (frontend), package.json, tsconfig, vitest
- [x] 2. Core: config (.env + devices.yaml con zod), logger con rate limit, utilità per il tempo (Europe/Rome, guardia NTP)
- [x] 3. DB: migrazioni SQL (schema, hypertable, compressione, retention, continuous aggregate), runner delle migrazioni, registry device/metric
- [x] 4. Buffer writer (flush ogni 5 min e su SIGTERM, unnest bulk insert) + live state in memoria
- [x] 5. Client Modbus TCP minimale + mappa dei registri Huawei + driver dell'inverter (gruppi 10 s / 1 min / 5 min, eventi di stato)
- [x] 6. Driver Shelly EM Gen1 (polling) + endpoint di ingest Shelly H&T Gen1 (push)
- [x] 7. Driver Regione Toscana (cron 10/25/40/55, retry, upsert, pioggia da CUM00)
- [x] 8. Metriche derivate: consumo della casa, potenza delle stringhe, scostamento, altro consumo
- [x] 9. Servizio KPI (varianti A/B, delta con lag) + API Fastify (live, SSE, series, kpi, events, health)
- [x] 10. Alert Telegram (prelievo dalla rete, allarmi e stato dell'inverter, stringhe, offline, backup, disco)
- [x] 11. Backup (pg_dump | rclone rcat, config tar, retention 7 giornalieri + 4 settimanali)
- [x] 12. Frontend Svelte 5 + Vite + uPlot (7 viste, SSE, responsive, selettore tema Auto/Chiaro/Scuro) — build ok (60 KB gzip), svelte-check 0 errori
- [x] 13. Docker: Dockerfile multi-stage (Debian slim + PGDG), docker-compose.yml (tuning via -c), .env.example, config/devices.yaml — build ok (amd64, 139 MB compressi), stack avviato e healthy
- [x] 14. README: installazione sul Pi, tuning dell'OS, rclone, Telegram, migrazione all'SSD, ripristino
- [ ] 15. Verifica
  - [x] tsc + svelte-check 0 errori, 60 test passati, build ok (2026-12-18)
  - [x] verifica visiva di tutte le viste (desktop, mobile 390 px, chiaro/scuro) con un server finto: API, QueryService e registry veri, pool PG simulato (script in scratchpad, non nel repo)
  - [x] build dell'immagine e `docker compose up`: entrambi healthy, tuning §5.5 applicato, TimescaleDB 2.32.3 (2026-12-18)
  - [x] integrazione con TimescaleDB: migrazioni (non rieseguite al riavvio), hypertable, 3 continuous aggregate, 7 policy; ingest H&T → buffer → flush; flush su SIGTERM (0 righe perse); KPI giorno/mese esatti su contatori sintetici; serie a 5m; lettura reale della stazione Toscana con fuso corretto
  - [x] procedura di ripristino del README (pre_restore, pg_restore, post_restore): conteggi identici, refresh delle continuous aggregate ok
  - [ ] backup reale su Google Drive (serve l'OAuth di rclone)
  - [ ] primo avvio sul Pi con i dispositivi reali (unit id Modbus, report H&T, Toscana)

## TODO esterni (a carico dell'utente)
- [ ] Verificare la semantica di 32114/32106 rispetto a FusionSolar (decide la formula del consumo giornaliero)
- [ ] Verificare il significato di CUM00 (default: pioggia dell'ultimo intervallo da 15 min; il driver controlla la coerenza con CUM01)
- [x] H&T: External power supply attivato (2026-12-18)
- [ ] H&T: verificare in /settings che `external_power` valga 1
- [ ] H&T: configurare il report URL `http://<ip-pi>:3000/ingest/ht` (serve l'IP fisso del Pi)
- [ ] Prenotare nel DHCP gli IP fissi per il Pi e per l'H&T (192.168.77.107)
- [ ] Creare il bot Telegram (token e chat id)
- [ ] Autorizzare rclone su Google Drive (OAuth)
- [ ] Acquistare l'SSD e migrare il sistema

## Refoss EM06P (acquistato il 2026-12-18, non ancora installato)
Serve ad acquisire i carichi mancanti (boiler, induzione, prese...). In attesa dall'utente: IP fisso, mappa canali → circuiti, se lo Shelly EM resta, se l'autenticazione locale è attiva.
- Già noto (integrazione HA `refoss/refoss_rpc`): JSON-RPC 2.0 su HTTP; canali `em:1..6` con `power` (W), `voltage`, `current`, `pf`, `total_energy` / `total_ret_energy` (kWh, non si azzerano), contatori giorno/settimana/mese (si azzerano); auth facoltativa con utente `admin` + password (Digest, forse SHA-256).
- Da verificare sul dispositivo: endpoint, nomi dei metodi RPC, forma della risposta, segno della potenza.
- [ ] Interrogare il dispositivo in sola lettura (info + stato canali)
- [ ] Driver `refoss-em06p` configurabile da devices.yaml (+ test con risposte reali)
- [ ] Canali in Consumi, "Altro" ricalcolato; canali che misurano linee già coperte esclusi dalla somma


## Grafico al tocco di un dato (2026-12-18)
- [x] Store `lib/drill.svelte.ts` + `MetricDialog.svelte` (dialog, intervalli 6h/24h/7g/30g/1 anno, un grafico per unità, min/media/max o totale)
- [x] StatTile cliccabile (onclick → grafico, href → link); carichi aprono il grafico, "Oggi finora" porta alla vista Oggi
- [x] EnvPanel: letture e righe cliccabili
- [x] Direzione del vento a punti (LineSeries.dots)
- [x] Rimosse le card FV/casa/rete/batteria (duplicavano il diagramma): nodi del diagramma cliccabili, SOC minimo sotto la batteria; "Oggi finora" spostato nella colonna centrale
- [x] Typecheck, test, build, verifica visiva (chiaro e scuro)

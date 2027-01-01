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
  - [x] ~~backup reale su Google Drive~~ (sostituito dalla microSD)
  - [ ] primo avvio sul Pi con i dispositivi reali (unit id Modbus, report H&T, Toscana)

## TODO esterni (a carico dell'utente)
- [x] Semantica di 32114/32106: uscita AC (variante B), verificata sui dati del Pi del 2026-12-19; `yield_includes_battery: true`
- [x] Refoss letto ogni 10 s (richiesta utente)
- [ ] Sul Pi: deploy del flag variante B e del Refoss a 10 s (git pull + up -d --build)
- [ ] Verificare il significato di CUM00 (default: pioggia dell'ultimo intervallo da 15 min; il driver controlla la coerenza con CUM01)
- [x] H&T: External power supply attivato (2026-12-18)
- [ ] H&T: verificare in /settings che `external_power` valga 1
- [ ] H&T: configurare il report URL `http://<ip-pi>:3000/ingest/ht` (serve l'IP fisso del Pi)
- [ ] Prenotare nel DHCP gli IP fissi per il Pi e per l'H&T (192.168.77.107)
- [ ] Creare il bot Telegram (token e chat id)
- [x] ~~Autorizzare rclone su Google Drive~~ (non serve più)
- [ ] Acquistare l'SSD e migrare il sistema

## Refoss EM06P (installato il 2026-12-19)
Mappa canali dall'utente: A1 prese, B1 luci, C1 pompa di calore, A2 boiler, B2 piano induzione, C2 (scritto "C3") frigo+lavastoviglie.
Shelly EM resta: canale 1 (index 0) forno, canale 2 (index 1) lavatrice+asciugatrice.
- Già noto (integrazione HA `refoss/refoss_rpc`): JSON-RPC 2.0 su HTTP; canali `em:1..6` con `power` (W), `voltage`, `current`, `pf`, `total_energy` / `total_ret_energy` (kWh, non si azzerano), contatori giorno/settimana/mese (si azzerano); auth facoltativa con utente `admin` + password (Digest, forse SHA-256).
- [x] Shelly EM: index 0 = forno (`oven`), index 1 = lavatrice (heatpump passa al Refoss)
- [x] API dal sorgente di `Refoss/aiorefoss`:
  - `GET /rpc/Refoss.DeviceInfo.Get` in HTTP semplice, con il campo `auth_en`.
  - Il resto passa via WebSocket su `/rpc` con frame `{id, method, src, params?, auth?}`: `Refoss.Status.Get` (contiene `em:1..6`), `Refoss.Config.Get`, notifiche `NotifyStatus`.
  - Auth: errore 401 con `{realm, nonce, nc}` nel campo `error.message`. Si risponde con un oggetto `auth` nel JSON (`realm, username=admin, nonce, cnonce, response, algorithm=SHA-256`), dove response = sha256(ha1:nonce:nc:cnonce:auth:sha256("dummy_method:dummy_uri")) e ha1 = sha256(admin:realm:password).
  - Da provare: `GET /rpc/Refoss.Status.Get` in HTTP semplice (se funziona niente WebSocket), segno della potenza, ordine em:N ↔ A1..C2.
- [x] IP 192.168.77.94, auth_en=false, fw 2.1.13. `GET /rpc/Refoss.Status.Get` funziona in HTTP semplice. Nomi nella configurazione del dispositivo: em:1..6 = A1,B1,C1,A2,B2,C2 (Prese, Luci, PdC, Boiler, Induzione, Frigo+Lavastoviglie). Nessun `total_energy`: si usa `year_energy`. AP del dispositivo aperto (da far disattivare all'utente).
- [x] Driver `refoss-em06p` (channel A1..C2, invert) + test con la risposta reale; Refoss prima dello Shelly EM in devices.yaml
- [x] Icone oven/fridge/bulb/more; 8 colori dei carichi (validati) + grigio per "Non misurato"; verifica via API con il mock (browser non disponibile)
- [x] "Altro" = casa − somma di tutti i canali (automatico: submeterKeys); README/specs aggiornati
- [ ] Sul Pi: REFOSS_HOST in .env, git pull, up --build; verificare il segno della potenza dell'induzione (em:5 a riposo −2,5 W: rumore, ora azzerato)

## Grafico al tocco di un dato (2026-12-18)
- [x] Store `lib/drill.svelte.ts` + `MetricDialog.svelte` (dialog, intervalli 6h/24h/7g/30g/1 anno, un grafico per unità, min/media/max o totale)
- [x] StatTile cliccabile (onclick → grafico, href → link); carichi aprono il grafico, "Oggi finora" porta alla vista Oggi
- [x] EnvPanel: letture e righe cliccabili
- [x] Direzione del vento a punti (LineSeries.dots)
- [x] Rimosse le card FV/casa/rete/batteria (duplicavano il diagramma): nodi del diagramma cliccabili, SOC minimo sotto la batteria; "Oggi finora" spostato nella colonna centrale
- [x] Typecheck, test, build, verifica visiva (chiaro e scuro)

## Sankey dei flussi di energia (2026-12-19)
- [x] Componente `EnergySankey.svelte` (SVG a mano, 3 colonne: FV/batteria/rete → immessa/in batteria/casa → carichi + non misurato)
- [x] Flussi dai totali KPI: rete→casa = prelevato, batteria→casa = scaricato, FV→casa = consumo − prelevato − scaricato, FV→batteria = caricato, FV→rete = immesso
- [x] Hover (tooltip kWh e %), clic → grafico della potenza (drill), vista tabella, mobile (etichette centrali a sinistra sotto 560 px)
- [x] In cima alla vista Consumi; typecheck, build, verifica con screenshot di Edge headless via CDP (scratchpad/shot.mjs; l'estensione Chrome non era collegata)
- [x] Vista Ora: tolto "min SOC" sotto la batteria (richiesta utente); niente "immissione" con la rete a 0 W

## Vista Ora: gauge e Sankey di oggi (2026-12-19)
- [x] `Gauge.svelte` in cima alla colonna centrale, sopra "Carichi" (richiesta utente; prima erano in una riga dedicata) (semicerchio SVG, clic → grafico): prelievo rete 0..soglia (3,5 kW, tacca all'85 %, colore di stato + badge oltre l'85 % / la soglia), FV 0..6 kW, SOC 0..100 % (sotto: in carica/in scarica/ferma)
- [x] Riquadri "Oggi finora" sostituiti dal Sankey di oggi a tutta larghezza (sottotitolo autoconsumo/autosufficienza, link "Consumi ›")
- [x] EnergySankey: props `title` e `link`; su telefono etichette "In batteria"/"Immessa" sopra il nodo
- [x] svelte-check, build, screenshot desktop chiaro/scuro e telefono
- [x] Desktop (≥1200 px): tre colonne alla stessa altezza (stretch; diagramma centrato, riquadri dei carichi allungati, pannello Ambiente allungato); tolti il titolo "Carichi" e le scritte sotto i gauge (in carica / immissione); restano solo gli avvisi di soglia
- [x] Commit e push (ok dell'utente)

## Intestazione su una riga (2026-12-19)
- [x] Da 900 px: titolo, sezioni e azioni sulla stessa riga (circa 45 px in meno); sotto i 900 px le sezioni restano sulla seconda riga; screenshot a 1440, 1000 e 390 px
- [x] Commit e push dopo l'ok dell'utente (insieme al Refoss a 10 s)

## Tensione: registro 32069 e alert di tensione alta/bassa (2026-12-19)
- [x] Registro 32069 (tensione di fase all'inverter, U16 gain 10) nel gruppo 1 min
- [x] Config `alerts.voltage` (high_v 250, low_v 207, window_min 10, hysteresis_v 2)
- [x] AlertEngine: media mobile 10 min; alta sulla tensione dell'inverter, bassa su quella del contatore (37101); notifica all'ingresso e al rientro, alert attivo nell'interfaccia
- [x] Test (registri + alert), typecheck
- [x] devices.yaml, specs, decisions
- [x] Sul Pi: controllato il 32069: vale circa metà del 37101 → sostituito con il 32066 (vedi sotto)
- [x] Commit e push dopo l'ok dell'utente

## Shelly EM a 10 secondi (2026-12-19)
- [x] `interval_sec: 10` in devices.yaml, specs §3.2, decisions
- [x] Azzeramento dei negativi piccoli (noise_floor_w, default 10 W) nei driver Refoss e Shelly EM + test, poi commit e push

## "Altro consumo": medie sulla stessa finestra (2026-12-20)
- [x] `DerivedService.compute()`: media del minuto anche per i sottocontatori (prima: media casa − ultima lettura istantanea), max(0) solo sul risultato
- [x] Test: forno a cicli (entrambe le fasi), fallback all'ultima lettura per i contatori lenti, null se troppo vecchia
- [x] Typecheck + test, decisions/specs

## Notifica Telegram all'avvio (2026-12-21)
- [x] Migrazione 003: tabella `app_run` (avvio, arresto ordinato)
- [x] `alerts/startup.ts`: testo del messaggio (arresto ordinato / improvviso / primo avvio / riavvii ripetuti) e invio con ripetizioni finché la rete torna
- [x] `TelegramNotifier.serverTime()` (ora dall'header Date di Telegram: l'orologio del Pi dopo un blackout può essere sbagliato)
- [x] index.ts: registra l'avvio dopo listen, `stopped_at` nello shutdown
- [x] Test, typecheck
- [x] README/specs/decisions
- [x] Commit e push (c4ec7ef)
- [ ] Sul Pi: git pull, up --build; al secondo riavvio verificare il messaggio di arresto ordinato

## Tensione all'inverter: 32066 al posto del 32069 (2026-12-21)
- [x] Registro, commenti in config.ts e devices.yaml, specs
- [x] Test e typecheck
- [ ] Sul Pi: git pull, up --build; controllare che inverter_voltage sia vicino a grid_voltage

## Impostazioni batteria rilette ogni minuto, cambi registrati (2026-12-21)
Motivo: "End-of-discharge SOC" passa da 5% a 0% senza che l'utente lo cambi (dalle 22:11 alle 22:12 del 21/12).
- [x] 47081 (SOC max), 47082 (SOC min), 47086 (modalità) come metriche di stato nel gruppo 1 min → ogni cambio è un evento nel DB
- [x] Info batteria nell'interfaccia aggiornata a ogni lettura; log info al cambio
- [x] Test e typecheck
- [x] specs, decisions
- [x] Sul Pi: git pull, up --build; controllare gli eventi nella vista Impianto (la calibrazione si è vista negli eventi)

## Zoom sui grafici temporali (2026-12-23)
- [x] Chart.svelte: trascinamento orizzontale = zoom X, verticale = zoom Y (mai insieme), doppio clic = reset
- [x] Zoom conservato quando il grafico si ricostruisce (aggiornamenti, tema); azzerato se cambia periodo o unità
- [x] Pulsante "Azzera zoom" visibile quando lo zoom è attivo (serve anche su touch)
- [x] svelte-check, verifica nel browser
- [x] decisions

## Ritorno alla lettura unica delle impostazioni batteria (2026-12-23)
- [x] driver.ts, registers.ts, store.ts, test riportati allo stato precedente a 44239de (la correzione 32066 resta)
- [x] Eventi di metriche non più registrate esclusi da /api/events (restano nel DB)
- [x] specs, decisions
- [x] Test e typecheck
- [ ] Sul Pi: git pull, up --build

## Allarme stringhe: meno falsi positivi (2026-12-23)
- [x] Analisi di string_deviation al minuto (19–23/12) per scegliere la soglia
- [x] devices.yaml: deviation_pct 60, duration_min 30; specs §4.2, README, decisions
- [x] Commit e push (5d3edf2)
- [ ] Sul Pi: git pull e `docker compose restart app` (config montata, letta all'avvio: niente --build)

## Cloud scollegato, segnale Wi-Fi, temperatura della batteria (2026-12-24)
- [x] docs/registri-sun2000.md: lista dei registri da documentazione Huawei e huawei-solar-lib
- [x] Letture facoltative isolate nel driver: 37022 (temp. batteria), 35127 (cloud), 35104 sulla SDongle (Wi-Fi)
- [x] Alert Telegram `cloud`: fatto e poi tolto, l'utente non lo vuole
- [x] Vista Impianto: temperatura batteria, Wi-Fi, cloud
- [x] Test, typecheck, build
- [x] specs, README, decisions
- [x] Commit e push
- [ ] Sul Pi: git pull, up --build; controllare temperatura della batteria e cloud

## Tolto il segnale Wi-Fi della Dongle (2026-12-26)
- [x] Driver, config, vista Impianto, test, specs, decisions
- [x] Commit e push

## Qualità della connessione internet (2026-12-26)
- [x] Driver `internet-dns` (DNS UDP ogni 30 s, 1.1.1.1 e 8.8.8.8), config, test
- [x] Vista Internet: latenza, jitter, richieste perse, interruzioni
- [x] specs, decisions
- [x] Verifiche: test, typecheck, prova reale della sonda, vista con dati finti (la query degli eventi con filtro non è provata su un DB vero)
- [x] Commit e push
- [ ] Sul Pi: git pull, up --build; controllare la vista Internet

## Luce esterna: Shelly 1PM (2026-12-29)
- [x] Driver `shelly-gen1-relay`, config, `POST /api/relay/:code`, test
- [x] Interruttore nella vista Ora; cambi di stato esclusi dagli eventi della vista Impianto
- [x] README, specs, decisions, .env.example
- [x] Verifiche: test, typecheck, svelte-check, build; lettura e comando (stesso stato) sullo Shelly vero; interfaccia con relè finto
- [x] Commit e push
- [x] Sul Pi: `SHELLY_LIGHT_HOST` in .env PRIMA di git pull, up --build; provare l'interruttore
- [ ] Router: IP fisso per lo Shelly 1PM (è in DHCP)
- [x] Interruttore spostato sotto i consumi (richiesta dell'utente)
- [x] Commit e push dello spostamento
- [ ] Sul Pi: git pull, up --build

## Refoss bloccato (2026-12-30)
- [x] Diagnosi dal registro del Cudy; IP statico impostato dall'utente, Refoss tornato
- [ ] Dal 2026-12-31: verificare che siano spariti i buchi ogni 4 h di inverter e Shelly EM (previsti alle 14:52 e 18:53 del 30/12, poi ogni 4 h)
- [x] Backup spostato sulla microSD (`backup/`, con .env); tolti rclone e Google Drive
- [x] Commit e push
- [x] Sul Pi: aggiornato, backup manuale riuscito il 2026-12-30 (dump 13 MB, su mmcblk0p2; dati su sda1)
- [ ] 2026-12-31: verificare il backup automatico delle 03:30
- [ ] Prova di ripristino su un PC con Docker

## Clima: temperature dei due piani e comando della pompa di calore (richiesta del 2027-01-01)
Termostati Vimar (probabile 02912) su 192.168.77.100 e .105; nessun accesso locale (vedi decisions.md).
- [x] Verifica in rete e manuale del 02912
- [x] ~~Sensori e relè in parallelo~~ (sostituiti dal cloud)
- [ ] Shelly H&T ora su 192.168.77.92 (non più .107): prenotare l'IP e correggere README.md e specs.md
- [x] Prova di lettura con l'account dell'utente: riuscita per entrambi (script poi rimosso, sostituito dal driver)
- [x] Driver vimar-thermostat (account, sessione, letture, comando a tempo), API, vista Clima, test, documentazione
- [x] Primo comando reale dalla vista Clima: funziona (confermato dall'utente)
- [x] Sul Pi: VIMAR_EMAIL e VIMAR_PASSWORD nel .env, git pull, up -d --build
- [x] Logica del surplus (app/src/control/surplus.ts), con i valori scelti dall'utente
- [x] Vista Ora: temperature dei due piani nel riquadro Ambiente (gruppo "Piani")
- [x] Surplus: deploy sul Pi (con l'aggiornamento della TV)
- [ ] Surplus: verifica alla prima giornata di sole

## TV LG in kilowatto: acceso/spento e ore al giorno (2027-01-01)
TV 50NANO756PR (webOS 6), trovata su 192.168.77.111 (MAC 24:e8:53:b1:2e:0e); WebSocket aperto su 3000 e 3001.
- [x] Driver `lg-webos` (stato ogni 30 s), config, comando `tv-pair`, test
- [x] Vista Ora: riquadro TV con ore al giorno; eventi esclusi dalla vista Impianto
- [x] README, specs, decisions, .env.example
- [x] Typecheck, test, svelte-check, build, verifica visiva (dati finti)
- [x] Abbinamento con la TV vera (chiave consegnata all'utente, da mettere nel .env del Pi)
  - 1° tentativo (2027-01-01, su .111): abbinamento riuscito, ma getPowerState risponde `401 insufficient permissions` con il solo READ_POWER_STATE. aiowebostv (Home Assistant) chiede un elenco molto più ampio, comandi compresi. 
  - 2° abbinamento con i soli READ_* (autorizzato dall'utente): ancora 401, ma getForegroundAppInfo funziona a TV accesa; driver, test e documentazione aggiornati
  - [x] TV spenta: non risponde su nessun indirizzo (due letture a 30 s) = "Spenta"
- [x] Router: IP fisso per la TV: 192.168.77.97 (prenotato dall'utente; prima .111)
- [x] Commit e push (insieme al surplus)
- [x] Sul Pi: TV sul .97, .env, aggiornamento; riquadro TV funzionante (confermato dall'utente, 2027-01-01)

## App attiva sulla TV, con storico (2027-01-01)
Scelta dell'utente: app con storico (ore per app), cancellazione automatica dopo 30 giorni.
- [x] Driver: metrica `app` (evento a ogni cambio, id dell'app come etichetta), test
- [x] Cancellazione automatica (`app_history_days`), test
- [x] Riquadro TV: app attuale e ore per app; eventi esclusi dalla vista Impianto
- [x] README, specs, decisions
- [x] Controlli, verifica visiva (dati finti; la DELETE non è provata su un DB vero), lettura sulla TV vera
- [x] Commit e push
- [x] Sul Pi: aggiornato, riquadro TV funzionante (confermato dall'utente)
- [ ] Dal 2027-02-01: controllare che gli eventi `app` oltre i 30 giorni vengano cancellati

## Finestra TV: barra grigia e asse (2027-01-01)
- [x] `/api/events` comprende gli eventi non ancora scritti sul DB (prima: fino a 5 min di ritardo, tempo attribuito ad "Altro"), test
- [x] Asse in minuti sotto 1,5 h; nome dell'app nel sottotitolo se è una sola
- [x] Commit e push
- [ ] Sul Pi: git pull, up -d --build; controllare che la barra di oggi mostri l'app

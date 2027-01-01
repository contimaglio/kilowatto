# Decisioni tecniche — kilowatto

Formato: decisione, poi motivazione.

## 2026-12-18 — Revisione delle specifiche

- **Hardware: Raspberry Pi 4 (4/8 GB), OS a 64 bit.** Per ora su SD, poi su SSD SATA con adattatore USB 3 UASP (chip ASMedia) e avvio dell'intero OS da SSD.
  Perché: TimescaleDB arm64 richiede un OS a 64 bit; l'SSD elimina il problema dell'usura della SD.
- **Stack: Node.js / TypeScript, Fastify, `modbus-serial`.** Scelta dell'utente.
- **Frontend: Svelte 5 + Vite (build statica servita da Fastify), uPlot, SSE, SVG custom per il flusso energetico.**
  Perché: l'utente vuole un'interfaccia leggera e custom, non Grafana, perché i dati FV vanno correlati e interpretati.
- **Deploy: 2 container (`app` e `timescaledb`).** Collector, API e UI stanno in un unico processo Node.
  Perché: meno RAM e meno complessità sul Pi.
- **Nessuna autenticazione; accesso remoto via Tailscale.** Scelta dell'utente. L'interfaccia non va mai esposta su internet.
- **Inverter Huawei: Modbus TCP sulla porta 6607, connettività verificata dall'utente.**
- **Consumo istantaneo = P_AC (32080) − P_rete (37113).**
  Perché: la potenza della batteria è sul lato DC ed è già inclusa nella P_AC; sommarla porterebbe a contarla due volte.
- **Formula del consumo giornaliero: variante B (verificata il 2026-12-19).** 32114/32106 contano l'uscita AC dell'inverter, scarica della batteria inclusa e carica dai pannelli esclusa: Δ32114 ≈ ∫32080 (errore 0,006 kWh ogni 15 min) e non ∫32064 (errore 0,25 kWh). Consumo = prodotta − immessa + prelevata; produzione FV = ∫32064. Flag `yield_includes_battery: true`; i KPI si calcolano a ogni richiesta, quindi vale anche per i giorni passati senza ricalcolare gli aggregati.
- **Contatori di energia letti ogni 5 minuti, non una volta al giorno.** I delta si calcolano con continuous aggregate.
  Perché: si regge una lettura fallita e si ottiene anche il dettaglio orario.
- **Shelly H&T SHHT-1 Gen1: acquisizione in push**, con report URL `GET /ingest/ht?hum&temp&id`.
  Perché: il dispositivo va in sleep (verificato: uptime 14 s, `external_power: 0`). Anche con l'USB si sveglia solo circa ogni 10 minuti.
  Nel DB si salvano solo i valori ricevuti; la vista al minuto si ottiene con `time_bucket_gapfill` + `locf`.
- **Shelly EM Gen1 (SHEM): polling ogni minuto di `/status`, potenza più contatori di energia (`total`).**
  Perché: i contatori danno consumi esatti anche con i picchi che il polling istantaneo perde.
- **Regione Toscana: interrogazione ai minuti 10/25/40/55, con retry dopo 2 minuti (al massimo 2) se il dato non è pronto.**
  L'endpoint restituisce JSON con solo l'ultima lettura. I timestamp sono in ora locale (confermato dall'utente). Si salva con upsert sul timestamp dell'osservazione di ciascun sensore.
- **Scrittura a blocchi: flush ogni 5 minuti e flush su SIGTERM.** Il tempo reale si serve dalla memoria.
  Perché: meno scritture sulla SD; al massimo 5 minuti di dati persi se va via la corrente.
- **Conservazione: dati grezzi per 1 anno, compressi dopo 7 giorni; aggregati orari e giornalieri per sempre.**
- **Backup: `pg_dump -Fc | rclone rcat` su Google Drive, con OAuth utente; 7 copie giornaliere e 4 settimanali.** (Superata il 2026-12-30: backup sulla microSD.)
  Perché: i service account non hanno spazio su "My Drive"; lo streaming evita di scrivere il dump sulla SD.
- **Alert Telegram:**
  - prelievo dalla rete > 3,5 kW (rischio di distacco del contatore);
  - allarmi dell'inverter;
  - stringhe sbilanciate;
  - dispositivi offline;
  - backup fallito.

  **Nessun alert sul SOC basso**: la batteria arriva al 5 % ogni notte.
- **Schema: `measurement` è l'unica hypertable** (chunk da 7 giorni, compressione dopo 7 giorni con `segmentby metric_id`, retention 1 anno). **`event` è una tabella normale.** Il campo `metric.agg` guida le continuous aggregate.
  Perché: stati e allarmi sono pochissime righe e una hypertable non porterebbe vantaggi. Le continuous aggregate invece richiedono una hypertable come sorgente.
## 2026-12-18 — Implementazione

- **Client Modbus TCP scritto in casa (net.Socket, funzione 0x03) invece di `modbus-serial`.**
  Perché: `modbus-serial` porta con sé `serialport`, che ha binding nativi problematici su Alpine/arm64. A noi serve solo leggere holding register via TCP, cioè circa 100 righe. In più si controllano direttamente pausa dopo la connessione, timeout e serializzazione delle richieste.
- **Dipendenze minime del backend:** `fastify`, `@fastify/static`, `pg`, `croner`, `yaml`, `zod`. Logger custom (niente pino). Telegram via `fetch`.
- **Immagine `node:24-trixie-slim` (Debian) per build e runtime, `postgresql-client-16` dal repository PGDG, `rclone` ufficiale copiato da `rclone/rclone:1.76`.** Sostituisce la scelta iniziale `node:22-alpine`.
  Perché: per `postgresql16-client` su Alpine non risulta una build aarch64 (verifica di dicembre 2026), e `pg_dump` deve avere la stessa major del server (pg16). PGDG pubblica il client 16 per arm64. Il build su glibc evita anche problemi con i binari nativi di Vite e TypeScript 7. Node 24 come in sviluppo locale.
  rclone di Debian trixie è la 1.60.1 (2022): troppo vecchio per le API di Google, quindi si usa il binario statico ufficiale (multi-arch).
  Dimensioni misurate (amd64): 139 MB compressi, ~600 MB su disco nello store containerd; TimescaleDB 673 MB.
- **TimescaleDB fissato a `timescale/timescaledb:2.32.3-pg16`** (ultimo tag pg16 con arm64 a dicembre 2026). Per aggiornarlo: backup, cambio tag, `ALTER EXTENSION timescaledb UPDATE`.
- **Tuning di §5.5 con `-c` nel `command` del compose**, non con un file montato.
  Perché: i `-c` hanno la precedenza sul `postgresql.conf` generato da timescaledb-tune; montare un `config_file` esterno sposterebbe anche `data_directory` e `hba_file`.
- **`BUILD_TIME` scritto in un file durante la build e caricato dall'entrypoint**: nessun build arg da passare a mano.
- **`DISK_PATH` (default `/`, nel compose `/data`)**: l'alert sullo spazio misura il disco dei dati, che dopo la migrazione può essere l'SSD.
- **`${VAR}` in `devices.yaml` sostituite dopo il parsing, solo nei valori stringa.**
  Perché: prima la sostituzione girava sul testo grezzo e falliva sui commenti che citano `${...}`; inoltre un valore sostituito poteva alterare la struttura YAML.
- **Pioggia: `CUM00` = pioggia dell'intervallo da 15 minuti che termina al timestamp** (default, da verificare). Il driver confronta la somma degli ultimi 4 `CUM00` con `CUM01` e logga un warning se non coincidono.
  Dati osservati: alle 18:00 `CUM00` 0,4 e `CUM01` 4,6.
- **Delta giornalieri dei contatori = last(giorno) − last(giorno precedente)**, con lag nella query KPI; se il giorno precedente non c'è, si usa last − first.
  Perché: last − first dentro il bucket perderebbe l'energia tra l'ultimo campione di un giorno e il primo del successivo.
- **Continuous aggregate direttamente su `measurement`** (non gerarchiche), con `materialized_only = false` per includere i dati recenti. Ogni bucket calcola avg, min, max, first, last, sum e le componenti sin/cos; chi legge sceglie in base a `metric.agg`.
- **Serie sparse (H&T): la "locf" si fa nel grafico (linea a gradini)**, non con `time_bucket_gapfill` nella query.
  Perché: visivamente è equivalente e le query restano semplici.

- **svelte-check con TypeScript 7 tramite `@sveltejs/ts-content-mapper`** (`contentMappers` nel `web/tsconfig.json`).
  Perché: con i workspace npm il TypeScript 7 di `app` viene sollevato nella root e svelte-check carica quello; un TS5 locale a `web` veniva ignorato. Il content mapper è la strada indicata da svelte-check; verificato che rileva gli errori nei file `.svelte`.
- **Router a hash nel frontend** (`#/oggi`, …): nessuna libreria, e il backend non deve gestire il fallback delle rotte SPA.

- **Tema: Auto (default, segue il sistema) / Chiaro / Scuro**, scelta salvata in localStorage (`kilowatto.theme`) e applicata con `<html data-theme>`. I token scuri sono ripetuti per `[data-theme='dark']` e per la media query con `:not([data-theme='light'])`. I grafici uPlot (canvas) si ricostruiscono su `theme.version`.
- **Grafici: i buchi creati dall'allineamento di serie con cadenze diverse diventano `undefined` (uPlot li scavalca); restano `null` solo i buchi più lunghi di 3 volte la cadenza tipica della serie.**
  Perché: H&T (~10 min) e stazione (15 min) su timestamp diversi producevano linee spezzate o invisibili. È emerso dalla verifica visiva.
- **Colori per entità anche in Storico**: FV, casa, batteria e rete hanno sempre il loro colore; le altre metriche prendono i colori restanti in ordine fisso.
- **Asse del tempo in formato italiano a 24 ore** (formati e nomi dei mesi passati a uPlot); prima usava il default americano.
- **Chart: `width` non è una dipendenza della ricostruzione**; i ridimensionamenti passano da `setSize`.

- **Notifica Telegram di prova**: pulsante nel menu Sistema (`POST /api/telegram/test`, solo da IP privato, al massimo una al minuto) e comando `node dist/index.js telegram-test`, che non richiede il DB. Un solo tentativo, con la descrizione dell'errore di Telegram; il token viene mascherato nei messaggi.
  Perché: `send()` ripete e in caso di errore scrive solo nel log, quindi non serviva a verificare la configurazione.

- **Vista Ora a tre colonne** (≥1200 px): flussi | energia | Ambiente (camera + dati della stazione, senza citare la fonte). 900–1200 px: Ambiente sotto l'energia; mobile: una colonna.
- **Icone SVG proprie** (`components/Icon.svelte`, nessuna dipendenza) su badge tinti con il colore dell'entità; ambiente con icone neutre. Icone e colori dei carichi derivati dal codice della metrica (`lib/loads.ts`), coerenti con la vista Consumi.
- **Stile**: ombre morbide a due livelli, angoli da 16 px, sfondo con sfumature tenui nei colori FV/casa, header semitrasparente con blur, navigazione a pillola. Superfici dei grafici invariate (#ffffff / #191919), perché la palette è validata su quelle.
- **Dettaglio al tocco**: un solo `<dialog>` globale (`MetricDialog`) aperto da uno store, non una route: si chiude con Esc o toccando fuori e non perde lo stato della pagina. Un grafico per unità (batteria = SOC + potenza su due grafici), step automatico del server, aggiornamento ogni 60 s negli intervalli brevi.
- **Niente doppioni nella vista Ora**: FV, casa, rete e batteria stanno solo nel diagramma dei flussi (nodi cliccabili); le card restano per i carichi e per i totali del giorno.
- **Canali Shelly EM corretti (2026-12-18)**: sull'impianto il canale 0 è la pompa di calore e l'1 la lavatrice. Nel file si cambia solo `index`, non l'ordine dell'elenco, così i colori restano gli stessi. Lo storico già registrato si corregge scambiando i `code` delle 4 righe in `metric` (washer/heatpump × power/energy): le misure restano dove sono e le continuous aggregate non vanno ricalcolate, perché sono raggruppate per `metric_id`.
- **Refoss EM06P via HTTP semplice (2026-12-19)**: `GET /rpc/Refoss.Status.Get` risponde senza WebSocket, quindi il driver è un polling come quello dello Shelly EM. Il firmware non ha un contatore totale: come contatore si usa `year_energy`, e il reset di capodanno passa dalla regola esistente "ripartenza da un valore piccolo". L'alternativa, integrare la potenza, sarebbe meno precisa. I canali si configurano con l'etichetta fisica (A1…C2), che è quella che l'utente vede sulle pinze.
- **Colori dei carichi**: 8 slot nell'ordine load-1..4 poi casa/rete/batteria/FV (validato per coppie adiacenti, in chiaro e in scuro), assegnati secondo l'ordine in devices.yaml. Il Refoss sta prima dello Shelly EM, così i carichi principali prendono i colori che non coincidono con le entità. "Non misurato" è in grigio (--ink-2).
- **Sankey dei flussi (vista Consumi)**: SVG scritto a mano, senza d3-sankey. Le colonne sono fisse (fonti → destinazioni → carichi), quindi il layout si calcola in poche righe. I flussi si ricavano dai totali KPI già esistenti, senza modifiche al backend. Si assume che la batteria si carichi solo dal FV, perché i totali non distinguono la carica dalla rete. Una sola scala per tutte le colonne, così gli spessori sono confrontabili.

## Decisioni di specifica (continua)

- **Confronto tra le stringhe (le due stringhe sono identiche): |P1−P2|/max(P1,P2), calcolato solo sopra 500 W.** Anomalia se supera il 10 % per 15 minuti.

## Gauge nella vista Ora (2026-12-19)
- Richiesti dall'utente anche se duplicano il diagramma. Il fondo scala del prelievo è la soglia configurata (`gridImportThresholdW`, 3,5 kW), così gauge, banner e alert usano lo stesso numero; tacca all'85 % = inizio dell'avviso. FV a 6 kW (potenza nominale dell'inverter, costante nel codice).
- Durante l'immissione il gauge del prelievo resta a 0 e il sottotitolo mostra "immissione X kW".
- "Oggi finora" diventa il Sankey di oggi: i quattro totali erano già nodi del diagramma; autoconsumo e autosufficienza vanno nel sottotitolo.

## Refoss a 10 secondi (2026-12-19)
- Richiesta dell'utente: la potenza del Refoss è istantanea, e a 60 s i carichi brevi sfuggivano. Ora viene letto ogni 10 s, allineato all'inverter, così anche "Non misurato" (casa − carichi) usa letture dello stesso istante. Costo: circa 6 volte più righe grezze per 12 metriche, pochi MB al mese dopo la compressione. Lo Shelly EM resta a 60 s.

## Tensione: registro 32069 e alert alta/bassa (2026-12-19)
- Aggiunto il 32069 (tensione di fase all'inverter). Il 37101 è letto dal contatore al punto di consegna: durante l'immissione l'inverter vede una tensione più alta per la caduta sul cavo, ed è su quella che scatta la protezione di massima tensione. min 0 sulla metrica perché in standby il registro può valere 0; l'alert ignora i valori sotto 100 V.
- Alert sulla media mobile di 10 min, come la 59.S1 della CEI 0-21 (253 V su 10 min): i picchi di un minuto non contano. Soglia alta 250 V (avviso prima del distacco), bassa 207 V (EN 50160, 230 V − 10 %), isteresi 2 V, nessun promemoria.
- Alta sulla tensione all'inverter, bassa su quella al contatore: per la bassa conta il punto di consegna (responsabilità del distributore), e la tensione al contatore c'è anche con l'inverter spento.
- La bassa è stata aggiunta su domanda dell'utente: è più rara con il FV, ma segnala linee deboli o un neutro difettoso e protegge pompa di calore e motori.

## Shelly EM a 10 secondi (2026-12-19)
- Richiesta dell'utente, per lo stesso motivo del Refoss: forno e lavatrice ora hanno la stessa cadenza degli altri carichi, e "Non misurato" usa letture dello stesso istante. Il Gen1 regge senza problemi un GET /status ogni 10 s. Cambia solo `interval_sec` in devices.yaml (default del driver resta 60).

## Negativi piccoli azzerati (2026-12-19)
- Refoss e Shelly EM: una potenza tra −`noise_floor_w` (default 10 W, per dispositivo) e 0 diventa 0 già in acquisizione, così DB, grafici e alert vedono lo stesso valore. Motivo: sono carichi puri e il verso delle pinze è giusto; a riposo il rumore arriva a −5 W (es. induzione −2,5 W).
- Sotto −10 W il valore resta com'è: un negativo grande vuol dire pinza al contrario, e azzerarlo nasconderebbe l'errore.
- Effetto collaterale accettato: la media della potenza a riposo sale di 1–2 W ("Non misurato" scende di altrettanto). I kWh non cambiano perché vengono dai contatori. I dati già salvati non vengono toccati.

## "Altro consumo": medie sulla stessa finestra (2026-12-20)
- Domanda dell'utente sui carichi a cicli (forno, induzione: 1 kW ↔ pochi W ogni pochi secondi). `compute()` toglieva dalla media del minuto della casa l'ultima lettura istantanea dei sottocontatori: il carico finiva in "altro" oppure dava un valore negativo, tagliato a 0, quindi la serie era sovrastimata in modo sistematico. Ora si toglie la media dello stesso minuto di ogni sottocontatore (le letture sono tutte sulla griglia dei 10 s) e il taglio a 0 si fa solo sul risultato.
- Resta lo sfasamento reale di 0,5–2 s tra le letture (Modbus lento, HTTP): non ha una direzione preferita e con la media si compensa. Dai contatori di energia non si può: quello dell'inverter si legge ogni 5 min con risoluzione 0,01 kWh.
- Fallback per un contatore senza letture nel minuto (lento o lettura persa): ultima lettura se ≤ 2 min, come prima. I kWh di "Non misurato" (Sankey, Consumi) vengono dai contatori e non cambiano. I dati già salvati non vengono ricalcolati.

## Notifica Telegram all'avvio (2026-12-21)
- Richiesta dell'utente: accorgersi dei blackout. Arresto ordinato e improvviso si distinguono con la tabella `app_run`: lo shutdown (SIGTERM/SIGINT) scrive `stopped_at` dopo il flush finale. Se è NULL, il processo precedente è morto senza arresto ordinato (blackout, crash, OOM, kill). Il `sudo reboot` del Pi passa da SIGTERM, quindi risulta ordinato.
- Durata del fermo: per l'arresto ordinato si usa `stopped_at`; per quello improvviso l'ultimo dato in `measurement`, che può essere fino a FLUSH_INTERVAL_SEC (5 min) prima dello spegnimento. Il messaggio lo dice.
- L'ora di avvio è l'ora dei server di Telegram (header Date di getMe) meno `performance.now()`, non l'orologio del Pi. Motivo: senza RTC, dopo un blackout l'ora può essere sbagliata finché NTP non si sincronizza, e il router riparte più lentamente del Pi. Lo stesso calcolo dice se il messaggio parte in ritardo (oltre 2 min dopo l'avvio = rete assente), e in quel caso il testo lo riporta.
- L'invio si ripete con backoff 10 s → 5 min, per al massimo 24 h. Su un 4xx (tranne 429: token o chat id sbagliati) si smette subito. Il ciclo si interrompe con lo shutdown.
- Riavvii a ripetizione (crash continui con `restart: unless-stopped`): dal terzo avvio nell'ultima ora arriva un solo avviso, poi silenzio, per non intasare la chat. Un avvio fallito prima della registrazione (config non valida, DB irraggiungibile) non manda niente.
- Nessuna opzione per disattivarla: è un messaggio per avvio, e i riavvii voluti sono rari.

## Tensione all'inverter dal 32066 (2026-12-21)
- Sul SUN2000-6KTL-L1 (monofase) il 32069 "tensione di fase A" vale circa metà della tensione di rete: 113 V, contro i 230,7 V del 32066 e i 230,1 V del contatore (37101), letti insieme via Modbus. Con quel valore l'alert di tensione alta (250 V) non poteva mai scattare. Ora la metrica `inverter_voltage` legge il 32066 (U16, gain 10), con lo stesso codice: grafici e alert restano invariati.
- I valori già salvati (dal 2026-12-19, circa la metà del reale) non sono stati corretti.

## SSD: solo i dati, kilowatto non parte senza SSD (2026-12-21)
- Sul Pi dell'utente l'SSD (Lexar NS100 mSATA, adattatore Realtek RTL9201) ospita solo `DATA_DIR` (/mnt/ssd/kilowatto); il sistema resta sulla SD. Motivo: le scritture continue sono quelle di Postgres; spostare solo i dati è più semplice e non richiede l'avvio da USB. README §6 ora documenta entrambe le strade.
- fstab con `nofail` (il Pi deve partire anche senza SSD). I bind mount di `DATA_DIR` nel compose usano la sintassi lunga con `create_host_path: false`: se la cartella manca (SSD non montato) Docker non avvia i container di kilowatto, invece di creare la cartella sulla SD dove Postgres inizializzerebbe un DB vuoto, nascondendo il guasto.
- Scartato `RequiresMountsFor=/mnt/ssd` su docker.service (prima proposta): blocca tutti i container, e sul Pi gira anche AdGuard, il DNS di casa. Un guasto dell'SSD non deve lasciare la casa senza rete.
- Conseguenza: alla prima installazione `<DATA_DIR>/postgres` va creata a mano (README §2).

## Impostazioni della batteria rilette ogni minuto (2026-12-21)
- Il 21/12 "End-of-discharge SOC" (47082) è risultato a 0% invece di 5%. L'utente l'ha riportato a 5%: la scarica si è fermata alle 22:11:10 ed è ripartita alle 22:12:00, quindi il valore è stato riscritto a 0% entro un minuto. kilowatto non scrive registri, e sulla LAN l'inverter espone solo la 6607: l'origine più probabile è il cloud FusionSolar (account dell'installatore o configurazione dell'impianto). L'utente non ha Home Assistant né servizi di gestione della batteria.
- 47081, 47082 e 47086 diventano metriche di stato lette ogni minuto: l'evento nel DB c'è solo al cambio (lo store già lo fa per gli stati, e il seed dal DB evita doppioni dopo un riavvio). Non serve una tabella nuova, e i cambi compaiono già negli eventi della vista Impianto. Il log dei cambi è a livello warn, così si vede anche con il livello di default.
- Lettura separata dal gruppo "minute", con un try/catch suo: se un firmware rifiutasse quei registri, l'acquisizione dei dati non si deve fermare.
- Costo: 2 richieste Modbus in più al minuto (47081–47082 in un blocco, 47086 da solo).
- Nessuna notifica Telegram al cambio: non richiesta.

## Zoom sui grafici temporali (2026-12-23)
- Richiesta dell'utente: trascinamento orizzontale = zoom X, verticale = zoom Y, mai insieme; doppio clic = reset. Si usa la selezione di uPlot con `drag: { x: true, y: true, uni: Infinity, dist: 8, setScale: false }`: con `uni` infinito uPlot sceglie sempre una sola direzione, quella prevalente; sotto 8 px resta un clic. Le scale si impostano a mano nell'hook `setSelect`.
- Lo zoom Y passa dalla funzione `range` della scala y: così resta anche quando poi si zooma in X (altrimenti uPlot riadatterebbe y ai dati visibili).
- Lo stato dello zoom vive nel componente, fuori da uPlot: sopravvive alle ricostruzioni (aggiornamento ogni 60 s nel dettaglio, cambio tema). Si azzera se cambia l'unità, se la durata dell'intervallo cambia più del 20 % o se il nuovo intervallo si sovrappone al vecchio per meno della metà (cambio di giorno o di periodo).
- Pulsante "Azzera zoom" nell'intestazione quando lo zoom è attivo: rende la funzione visibile e serve dove il doppio clic non è comodo. Su touch uPlot non gestisce il trascinamento, quindi lì lo zoom non c'è.
- Solo per i grafici temporali (Chart.svelte); barre e dispersione restano come sono.

## Ritorno alla lettura unica delle impostazioni batteria (2026-12-23)
- Il passaggio a 0% del 21/12 era una calibrazione del SOC fatta dall'inverter: minimo a 0%, scarica fino a 0%, carica dalla rete fino al 100%, e alle 00:36:30 del 22/12 il minimo è tornato da solo al 5%. Chiarita la causa, l'utente ha chiesto di togliere la rilettura ogni minuto: 47081, 47082 e 47086 si leggono di nuovo una volta alla connessione.
- Gli eventi già salvati per `battery_max_soc`, `battery_min_soc` e `battery_working_mode` restano nel DB (nessuna cancellazione). `/api/events` salta gli eventi di metriche che il registro in memoria non conosce più, invece di mostrarli con nome "?".

## Allarme stringhe sbilanciate: 60 % per 30 minuti (2026-12-23)
- Con 10 %/15 min l'allarme scattava ogni giorno di sole (19, 21, 22, 23/12). Dati al minuto 19–23/12: il 20/12, nuvoloso, scostamento ≈ 2 % (pannelli e cablaggio equivalenti); con il sole diretto PV2 rende il 20–30 % in meno per ore, PV1 è più alta nel 84–100 % dei campioni. Le stringhe hanno lo stesso orientamento (§4.2), quindi è un'ombra ricorrente su PV2, non un guasto.
- Periodo più lungo sopra soglia: >30 % fino a 48 min, >40 % fino a 27 min, >50 % fino a 8 min, >60 % mai oltre pochi minuti (picco 63,5 %). Nessuna soglia sotto il 50 % separa l'ombra da un guasto.
- Scelta: 60 % per 30 min, solo config (nessun cambio di codice). Rileva i guasti grossi (stringa a zero, fusibile, connettore, metà stringa); un degrado lieve (un pannello, un diodo di bypass) non si vede più con questo allarme.
- Rilevare i degradi lievi richiederebbe un confronto con il comportamento tipico (rapporto PV2/PV1 per ora o per giorno rispetto ai giorni precedenti): non fatto, da valutare con qualche settimana di dati. In primavera, con il sole più alto, l'ombra potrebbe sparire: allora si può riabbassare la soglia.

## Cloud, Wi-Fi e temperatura della batteria (2026-12-24)
- 37022 (temperatura), 35127 (stato del sistema di gestione) e 35104 (segnale Wi-Fi, sulla SDongle con unit id 100) sono letture **facoltative**: per ultime nel tick, ciascuna con il suo try/catch e attesa crescente (5 min → 1 h). Perché: non sono verificate su questo impianto e la Dongle potrebbe non rispondere dalla porta 6607; un timeout costa la connessione, quindi non va ripetuto ogni minuto.
- Nessun alert Telegram per il cloud scollegato: scelta dell'utente. Il 35127 si mostra nella vista Impianto e i cambi finiscono tra gli eventi.
- **2026-12-26:** tolto il 35104 (segnale Wi-Fi) su richiesta dell'utente: riguarda la SDongle, non la connessione dell'impianto. Gli eventuali dati già salvati (`wifi_signal`, `wifi_status`) restano nel DB, non mostrati.
- Corretto un bug del client Modbus: l'evento 'close' del vecchio socket, arrivando dopo la riconnessione, azzerava la connessione nuova ("non connesso" al tick dopo un timeout).

## Qualità della connessione internet (2026-12-26)
- Richieste DNS via UDP invece del ping: nessun programma o permesso in più nel container (gira come utente `node`) e circa 150 byte a misura. Niente speedtest: 10 s a 100 Mbps sono circa 125 MB.
- Scelte dell'utente: ogni 30 s, nessuna misura verso il router (il Pi è collegato via cavo), nessun avviso Telegram. Per questo il driver risulta online anche a linea assente, altrimenti scatterebbe l'alert "offline".
- Linea assente solo dopo 3 richieste perse di fila su due server: un pacchetto UDP perso è normale. A linea già assente non si ripetono le verifiche.
- Limite: la durata di un'interruzione ha una precisione di 30 s, e quelle tra due misure non si vedono.

## Luce esterna: Shelly 1PM comandabile (2026-12-29)
- Richiesta dell'utente: accendere e spegnere a mano la luce davanti al portoncino. Il programma (tramonto, 22:30, 02:00) resta sullo Shelly, che funziona anche con il Pi spento; kilowatto non modifica le regole. È il primo dispositivo su cui kilowatto scrive.
- Comando esplicito on/off, non "toggle": se lo stato mostrato è vecchio, il risultato resta quello chiesto.
- La potenza si chiama `power` e non entra nei sottocontatori: il circuito delle luci è già misurato dal Refoss (B1), verrebbe contata due volte. Nessun contatore di energia (il `total` del Gen1 riparte da zero a ogni riavvio).
- `POST /api/relay/:code` accetta solo un corpo JSON e IP privati: l'interfaccia non ha autenticazione, e così un sito esterno aperto nel browser non può comandare la luce (servirebbe un preflight CORS, mai concesso).
- Una lettura iniziata prima di un comando si scarta: potrebbe riportare lo stato vecchio.
- Se resta offline per 10 min vale l'alert Telegram generale, come per gli altri dispositivi.

## Refoss bloccato: colpa del Cudy, non di kilowatto (2026-12-30)
- Il Cudy (Wi-Fi di Refoss, Shelly EM e inverter) scollegava tutti i client ogni 4 h e 8 s: nel suo registro `ubus_handle_cleanup` segue subito il rinnovo DHCP della sua WAN (lease 7200 s, un rinnovo ogni ora, uno su quattro scollega). Il Refoss a volte non rientrava (24, 26 e 30/12): ritentava ogni 5 s senza essere ammesso, finché non gli si toglieva corrente.
- Rimedio: IP statico 192.168.77.96 sul Cudy (prima 192.168.77.101 in DHCP), fuori dall'intervallo DHCP 100–199. La sola prenotazione non basta: i rinnovi continuerebbero.
- Le interruzioni di internet ogni 4 h al minuto :44:30 (vista Internet) sono un fenomeno distinto, non spiegato.

## Backup sulla microSD, niente Google Drive (2026-12-30)
- Scelta dell'utente: rclone con OAuth era troppo complicato (non era mai stato autorizzato, e con rclone non configurato la pipe faceva cadere l'app con EPIPE). Ora i file si scrivono in `backup/` del progetto, che sta sulla microSD, mentre i dati stanno sull'SSD. rclone tolto da immagine, compose e documentazione.
- `.env` incluso nell'archivio della configurazione, su richiesta dell'utente: file con permessi 0600.
- File `.part` rinominato solo alla fine: un backup interrotto non sostituisce quello buono dello stesso giorno.
- Limite noto: i dischi stanno nello stesso Pi. Consigliata una copia manuale ogni tanto sul PC.

## Termostati Vimar: niente accesso locale (2027-01-01)
- 192.168.77.100 e .105: rispondono al ping, nessuna porta aperta tra le 2.520 provate (scansione non completa), nessun annuncio mDNS/SSDP/Tuya in 20 s. Comandabili solo da app View e assistenti vocali.
- Manuale 02912: uscita a relè a contatto pulito NO-C, 5(2) A 240 V; l'ingresso digitale (120–240 V) genera solo un allarme e non agisce sul relè, quindi non serve per il comando.
- Proposta, non ancora confermata dall'utente: sensori di temperatura propri e relè a contatto pulito in parallelo al NO-C. kilowatto può solo aggiungere una richiesta, mai bloccare quella del termostato.
- **Strada scelta dall'utente: cloud Vimar** (2027-01-01), non i relè. Base: protocollo di github.com/ivhazu/ha-vimar-view (MIT), che dichiara il 02912 senza gateway; API non ufficiale, può cambiare. Il portale View Vimar riguarda la videocitofonia, non i termostati. IFTTT scartato: letture ogni 5-60 min secondo il piano.
- **Comando solo "a tempo" (Timed manual):** scade da solo, quindi un Pi fermo non lascia la casa a una temperatura sbagliata. kilowatto non cambia la durata (TimedManual: 120 min piano terra, 60 primo): è un'impostazione dell'utente.
- Rifiutati i comandi se il termostato non è in Programma o già a tempo. Limiti 15-23 °C (caldo) e 23-30 °C (freddo), più stretti di quelli Vimar.
- Refresh token solo in memoria: un login (e forse un'email) a ogni riavvio, ma nessun segreto in più su disco.
- Offline dopo 60 min, non 10: dipende da internet, per cui l'utente non vuole avvisi.

## Surplus fotovoltaico alla pompa di calore (2027-01-01)
- Soglie scelte dall'utente: immissione > 1,5 kW (consumo della pompa di calore) per 10 min e SOC >= 95 %, per dare la priorità alla batteria; aumento di 2 °C, perché con 1 °C il piano primo non partirebbe (programma 18, in casa 19,2). Prima scelta, poi cambiata: 1 kW e 1 °C. Con 1 kW, sullo storico 22/12-01/01 la condizione si verifica in 5 giorni su 11, per 15-55 min al giorno (senza contare l'effetto della pompa).
- Fine su produzione < consumo (media di 10 min), non sul prelievo dalla rete: con la batteria carica il prelievo resterebbe a zero mentre la pompa scarica la batteria.
- Inizio con ogni lettura sopra soglia ("per 10 minuti"), fine con la media: una nuvola breve non spegne.
- Telegram all'inizio e alla fine, su richiesta dell'utente (periodo di prova); `notify: false` lo toglie.
- Nessun comando allo spegnimento di kilowatto: l'aumento scade da solo sul termostato.

## TV LG: acceso/spento dalla rete locale (2027-01-01)
- Niente presa Tapo P100: non misura, quindi non distingue TV accesa e spenta. Lo stato lo dichiara la TV (webOS, WebSocket sulla 3000, quello incluso in Node: nessuna dipendenza).
- `getPowerState` risponde 401 con READ_POWER_STATE e anche con tutti i permessi READ_* (provato sulla TV vera). L'utente ha autorizzato solo permessi di lettura, non l'elenco completo con i comandi: si legge l'app in primo piano (ripiego di Home Assistant) e si tiene solo presente/assente. Il nome non si salva: sono abitudini di chi è in casa.
- Porta 3000 in chiaro invece della 3001: la 3001 ha un certificato autofirmato, che il WebSocket di Node accetta solo togliendo la verifica a tutto il processo.
- Mai "offline" per la TV: spenta di solito non risponde. Servono due letture a vuoto, perché il Wi-Fi può cadere per qualche secondo.
- Ore al giorno calcolate nell'interfaccia dagli eventi: nessuna tabella o metrica in più. Limite: se kilowatto è fermo mentre la TV si spegne, lo spegnimento risulta al riavvio.

## App attiva sulla TV, con storico (2027-01-01)
- Scelta dell'utente, dopo l'avviso sulla privacy: sostituisce la decisione precedente di scartare il nome dell'app. Non si leggono canale e titoli.
- Storico limitato a 30 giorni (`app_history_days`): è un registro di abitudini e serve solo per le ore per app. I dump dei backup lo contengono finché non vengono ruotati.
- L'evento si salva solo se cambia il valore numerico, quindi ogni app ha un hash del suo id; l'etichetta è l'id grezzo e il nome leggibile sta nell'interfaccia, così si può correggere senza toccare i dati.
- Limite di /api/events da 500 a 5000: i cambi di app sono frequenti e avrebbero spinto fuori gli eventi dell'inverter nella vista Impianto, che filtra dopo la lettura (e ne mostra al massimo 500).

## Eventi recenti nell'API (2027-01-01)
- `/api/events` unisce il buffer al DB, come già fanno le serie: prima un cambio di stato compariva solo al flush (5 min). Vale anche per le viste Impianto e Internet. Il flush non cambia (usura del disco).

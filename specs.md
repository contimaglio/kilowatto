# kilowatto — Specifiche

App per monitorare i consumi, la produzione fotovoltaica e i parametri ambientali di casa.

Gira su un Raspberry Pi con Docker Compose, salva su TimescaleDB e offre un'interfaccia web responsive che interpreta e correla i dati, invece di mostrare serie piatte.

> Le voci **TODO** sono punti ancora da verificare. Finché non sono chiusi, l'implementazione usa il default indicato.

---

## 1. Sorgenti di dati

| Sorgente | Modello | Protocollo | Modalità |
|---|---|---|---|
| Inverter FV + batteria + smart meter | Huawei SUN2000-6KTL-L1 | Modbus TCP, porta **6607** (connettività verificata) | polling |
| Misuratore di energia, 2 canali | Shelly EM **Gen1** (SHEM) | HTTP `GET /status` | polling |
| Misuratore di energia, 6 canali | Refoss **EM06P** (fw 2.1.13) | HTTP `GET /rpc/Refoss.Status.Get` | polling |
| Temperatura e umidità della camera | Shelly H&T **Gen1** (SHHT-1, fw v1.14.0) | HTTP **push** (report URL) | push |
| Luce esterna | Shelly **1PM** Gen1 (SHSW-PM, fw v1.14.0) | HTTP `GET /status`, `GET /relay/0?turn=on\|off` | polling + comando |
| TV | LG 50NANO756PR (webOS 6) | WebSocket SSAP, porta 3000 | polling |
| Stazione meteo | Regione Toscana, stazione `TOS11000045` | HTTP JSON | polling a orari fissi |

Altri misuratori si aggiungono con la sola configurazione (vedi §2 e §5).

---

## 2. Configurazione

- `.env`: segreti e parametri di rete:
  - host, porta e unit id dell'inverter;
  - IP degli Shelly;
  - credenziali del DB;
  - token e chat id di Telegram;
  - percorso del volume dei dati.
- `config/devices.yaml`: elenco dei dispositivi e delle metriche, con:
  - id e tipo del driver (`huawei-modbus`, `shelly-gen1-em`, `shelly-gen1-ht`, `shelly-gen1-relay`, `vimar-thermostat`, `toscana-cfr`, `internet-dns`, `lg-webos`);
  - indirizzo;
  - intervallo di polling;
  - mappatura dei canali (per esempio EM canale 0 = pompa di calore, canale 1 = lavatrice+asciugatrice);
  - unità di misura;
  - tipo della metrica: `gauge` (valore istantaneo), `counter` (contatore monotono) oppure `state` (stato o allarme).
- Aggiungere un nuovo Shelly dello stesso tipo = aggiungere una voce in `devices.yaml`, senza toccare il codice.

---

## 3. Acquisizione

### 3.1 Inverter Huawei (Modbus TCP)

Regole di connessione:
- **un solo client** alla volta: nessun'altra integrazione Modbus deve girare in contemporanea;
- pausa di **1 s** dopo la connessione, prima della prima richiesta;
- timeout di 5 s per richiesta;
- riconnessione con backoff esponenziale (da 1 s a 60 s);
- connessione persistente, non riaperta a ogni ciclo;
- letture a **blocchi contigui** di registri dove possibile, per ridurre il numero di richieste;
- **unit id** configurabile (da verificare: spesso 0 o 1).

Mappa dei registri. I valori di esempio vengono dal test di lettura; tipi e gain sono da confermare in implementazione confrontandoli con il test.

| Reg. | Descrizione | Tipo | Gain | Unità | Esempio | Frequenza |
|---|---|---|---|---|---|---|
| 32064 | Potenza dai pannelli (DC) | I32 | 1 | W | 0 | **10 s** |
| 32080 | Potenza attiva in uscita AC | I32 | 1 | W | 0 | **10 s** |
| 37765 | Potenza batteria (>0 carica, <0 scarica) | I32 | 1 | W | 0 | **10 s** |
| 37113 | Potenza rete (>0 immissione, <0 prelievo) | I32 | 1 | W | −1562 | **10 s** |
| 32016 | Tensione stringa PV1 | I16 | 10 | V | 194.5 | 1 min |
| 32017 | Corrente stringa PV1 | I16 | 100 | A | 0.09 | 1 min |
| 32018 | Tensione stringa PV2 | I16 | 10 | V | 191.9 | 1 min |
| 32019 | Corrente stringa PV2 | I16 | 100 | A | 0.08 | 1 min |
| 32114 | Energia prodotta oggi | U32 | 100 | kWh | 2.20 | 1 min |
| 32087 | Temperatura interna | I16 | 10 | °C | 30.6 | 1 min |
| 32066 | Tensione di rete ai morsetti dell'inverter (sul monofase il 32069 vale circa la metà) | U16 | 10 | V | 230.7 | 1 min |
| 37101 | Tensione di rete (contatore) | I32 | 10 | V | 230.0 | 1 min |
| 37760 | SOC batteria | U16 | 10 | % | 5.0 | 1 min |
| 37784 | Energia caricata oggi | U32 | 100 | kWh | 0.99 | 5 min |
| 37786 | Energia scaricata oggi | U32 | 100 | kWh | 0.91 | 5 min |
| 32106 | Energia prodotta totale | U32 | 100 | kWh | 14837.42 | **5 min** |
| 37119 | Energia immessa totale | I32 | 100 | kWh | 9885.59 | **5 min** |
| 37121 | Energia prelevata totale | I32 | 100 | kWh | 1272.76 | **5 min** |
| 37780 | Energia caricata totale | U32 | 100 | kWh | 2533.08 | **5 min** |
| 37782 | Energia scaricata totale | U32 | 100 | kWh | 2491.27 | **5 min** |
| 32089 | Stato inverter | U16 | — | enum | 0x0200 (in rete) | 1 min, salvato quando cambia |
| 32008–32010 | Allarmi 1–3 | U16 | — | bitfield | 0 | 1 min, salvato quando cambia |
| 37762 | Stato batteria | U16 | — | enum | 0x0002 (in funzione) | 1 min, salvato quando cambia |
| 37022 | Temperatura batteria | I16 | 10 | °C | da verificare | 1 min, facoltativo |
| 35127 | Connessione al cloud (valori non pubblicati da Huawei) | U16 | — | enum | da verificare | 1 min, facoltativo, salvato quando cambia |

I registri facoltativi si leggono per ultimi e un loro errore non ferma l'acquisizione: si riprova dopo 5 min, poi a intervalli raddoppiati fino a 1 h. Elenco completo dei registri documentati: `docs/registri-sun2000.md`.

Non si acquisiscono:
- 32086 (efficienza): di notte vale 100 % e non è significativa;
- 37107, 37117, 37118 (corrente, fattore di potenza e frequenza di rete): leggibili, ma non richiesti;
- 47081, 47082, 47086 (impostazioni della batteria): non servono come serie storiche. Si leggono una volta all'avvio e si mostrano nell'interfaccia.

> **Perché i contatori ogni 5 minuti e non una volta al giorno:** se l'unica lettura giornaliera fallisce si perde la giornata. Con letture frequenti i delta giornalieri e orari si calcolano in modo robusto con le continuous aggregate (§5.4). Lo spazio occupato è trascurabile.

### 3.2 Shelly EM Gen1

- `GET http://<ip>/status` ogni **10 secondi** (come inverter e Refoss; era 1 minuto fino al 2026-12-19).
- Per ogni canale `emeters[i]`:

  | Campo | Unità | Tipo di metrica |
  |---|---|---|
  | `power` | W | gauge |
  | `total` | Wh | counter |
  | `voltage` | V | gauge, solo per il canale 0 |
  | `is_valid` | — | si scarta la lettura se è falso |

- I **consumi** (orari e giornalieri) si calcolano dal contatore `total`, non dalla potenza istantanea. Così sono esatti anche con i picchi che il campionamento al minuto non vede.
- Mappatura dei canali:
  - canale 0 (canale 1 nell'app Shelly) = forno;
  - canale 1 (canale 2 nell'app Shelly) = lavatrice+asciugatrice.

### 3.2b Refoss EM06P

- `GET http://<ip>/rpc/Refoss.Status.Get` ogni **10 secondi** (come l'inverter, per vedere i picchi brevi; era 1 minuto fino al 2026-12-19): risposta JSON semplice, senza WebSocket (verificato sul dispositivo il 2026-12-19). La libreria ufficiale `aiorefoss` usa invece un WebSocket su `/rpc`.
- Canali `em:1`…`em:6` = pinze **A1, B1, C1, A2, B2, C2**. In `devices.yaml` si indica l'etichetta (`channel: C1`).
- Per ogni canale: `power` (W, gauge; `invert: true` se la pinza è montata al contrario), `voltage`, `current`, `pf`, e contatori `day_/week_/month_/year_energy` in kWh (risoluzione 1 Wh).
- **Rumore a riposo** (vale anche per lo Shelly EM): i carichi puri non possono avere potenza negativa, ma a riposo le letture arrivano fino a circa −5 W. Le potenze tra −`noise_floor_w` (default 10 W) e 0 diventano 0. Quelle più negative restano com'erano: di solito vuol dire pinza montata al contrario. I kWh non cambiano, perché vengono dai contatori.
- **Il firmware non espone un contatore totale.** Come contatore si usa `year_energy`: a capodanno riparte da zero, e la validazione (§3.5) accetta il reset come ripartenza. Si perde al massimo l'energia di un intervallo di lettura.
- Autenticazione locale (`auth_en`, SHA-256 digest dentro il JSON-RPC): non gestita, va lasciata disattivata.
- Mappatura dei canali:
  - A1 = prese, B1 = luci, C1 = pompa di calore;
  - A2 = boiler, B2 = piano a induzione, C2 = frigo+lavastoviglie.
- La pompa di calore deve avere un `code` che contiene `heatpump`: la vista Clima lo usa per la correlazione con i gradi giorno.

### 3.3 Shelly H&T Gen1: push

**Alimentazione:** alimentatore USB, senza pila (confermato dall'utente). Il firmware però ha `external_power: 0`, cioè crede di andare a batteria, e quindi va in **sleep**: non si può interrogare. Verificato: `uptime` 14 s, `act_reasons: ["sensor"]`. Il valore `bat` (86 %, 2,91 V) è la tensione fornita dall'adattatore e non ha significato: **il collector lo ignora** e non esiste un alert sulla batteria. Anche con l'opzione *External power supply* attiva, il dispositivo si sveglia solo circa ogni 10 minuti.

- **Endpoint:** `GET http://<ip-pi>:3000/ingest/ht?hum=<%>&temp=<°C>&id=shellyht-XXXXXX`
  - risponde subito con `200` e senza corpo: il dispositivo resta sveglio per pochi secondi;
  - valida i parametri: valori numerici, temperatura tra −40 e 80 °C, umidità tra 0 e 100 %;
  - `id` deve corrispondere a un dispositivo configurato, altrimenti risponde `404` e la richiesta viene ignorata;
  - timestamp = ora di ricezione sul Pi.
- **Configurazione del dispositivo** (manuale, a carico dell'utente):
  - Actions → *Report sensor values* = URL sopra, abilitato;
  - soglie a 0,5 °C e 1 % RH (già impostate);
  - **Settings → Sensor → *External power supply* attivo**: è alimentato via USB, quindi non ci sono controindicazioni;
  - periodo di sleep a 1 h (oggi è 12 h): con l'alimentazione esterna attiva conta poco, ma resta come ripiego;
  - IP fisso prenotato nel DHCP (oggi 192.168.77.107);
  - dopo la modifica, verificare in `/settings` che `external_power` valga `1`.
- **Frequenza attesa:** un report **circa ogni 10 minuti**, più uno a ogni variazione di 0,5 °C o 1 % RH.
- **Salvataggio:** si salvano solo i valori ricevuti, senza righe duplicate. La serie al minuto si ricostruisce in lettura con `time_bucket_gapfill` + `locf` (grafico a gradini).
- **Offline:** se non arriva nessun report per più di **30 minuti** (`expected_interval` configurabile in `devices.yaml`, default 10 min; l'allarme scatta dopo 3 intervalli).
- **TODO (decide l'utente):** per una lettura davvero continua serve un sensore sempre acceso, per esempio Shelly H&T Gen3 o Plus H&T alimentati via USB, oppure Plus 1 con Add-on e DHT22. Il driver Shelly generico deve poterlo accogliere.

### 3.3b Luce esterna (Shelly 1PM)

- Driver `shelly-gen1-relay`: `GET http://<ip>/status` ogni 10 s. Metriche: `output` (stato 0/1, un evento a ogni cambio) e `power` (W).
- Comando manuale dalla vista Ora: `GET http://<ip>/relay/0?turn=on|off`. Con i termostati (§3.3c) è l'unico dispositivo su cui kilowatto scrive.
- Il programma resta sullo Shelly e kilowatto non lo modifica (al 2026-12-29: accensione al tramonto, spegnimento alle 22:30 e alle 02:00). Un comando manuale vale fino alla regola successiva o al prossimo uso dell'interruttore a muro.
- Non è un sottocontatore: il circuito delle luci è già misurato dal Refoss (B1).
- Password locale non gestita, come per gli altri dispositivi.

### 3.3c Termostati Vimar (piano terra e piano primo)

- Due termostati Wi-Fi 02912 (`STW` nel cloud), che chiamano la pompa di calore. **Nessun accesso locale:** si passa dal cloud Vimar View, con l'account MyVimar (`VIMAR_EMAIL`, `VIMAR_PASSWORD`).
- API **non ufficiale**, ricavata da [ha-vimar-view](https://github.com/ivhazu/ha-vimar-view) (MIT): login OAuth2, poi un WebSocket per termostato. Può cambiare senza preavviso: il driver `vimar-thermostat` è isolato e, senza credenziali, non blocca l'avvio.
- Lettura ogni 60 s più le notifiche dei cambi. Metriche: `temperature`, `setpoint` (°C), `mode` e `demand` (stati: il termostato chiede caldo, freddo o niente).
- Un solo login per account all'avvio, poi refresh token (ogni login può generare un'email di Vimar). Credenziali rifiutate: nuovo tentativo dopo un'ora.
- Le due temperature si vedono nelle viste Ora (riquadro Ambiente) e Clima. Comando dalla vista Clima, **solo a tempo** (modalità "Timed manual", durata impostata sul termostato): alla scadenza il termostato torna da solo al programma, anche con il Pi fermo. Limiti: 15–23 °C in riscaldamento, 23–30 °C in raffrescamento.
- Se il termostato è spento, in assenza, in riduzione o in manuale il comando viene rifiutato: sono scelte dell'utente.

### 3.3d TV LG

- Driver `lg-webos`: ogni 30 s apre il canale locale della TV (`ws://<ip>:3000`, protocollo SSAP non documentato da LG) e chiede l'app in primo piano: se c'è, la TV è accesa. Permessi: solo letture, nessun comando (`getPowerState` con questi risponde 401).
- Metriche `on` (stato 0/1) e `app` (valore = hash dell'id, etichetta = id dell'app, 0 = nessuna), un evento a ogni cambio. Gli eventi `app` si cancellano dopo `app_history_days` giorni (default 30), all'avvio e ogni notte alle 03:15. Standby (nessuna app in primo piano) = spenta.
- Spenta anche dopo due letture di fila senza connessione, con l'ora della prima. Spenta e fuori rete non si distinguono: nessun alert "offline".
- Chiave ottenuta una volta con `tv-pair`. Se la TV la rifiuta si riprova dopo un'ora, per non far comparire di continuo la richiesta sullo schermo.
- Nella vista Ora: stato, app in uso e ore di oggi; al tocco, ore degli ultimi 14 giorni divise per app e orari di accensione. Niente consumi: la TV non li fornisce.

### 3.4 Regione Toscana (stazione TOS11000045)

- **Endpoint:** `https://cfr.toscana.it/monitoraggio/actions.php?action=station&id=TOS11000045`. Restituisce JSON (anche se il content-type dichiarato è `text/html`) con **solo l'ultima lettura** di ogni sensore. Non c'è storico: un dato non letto è perso.
- **Quando:** ai minuti **10, 25, 40 e 55** di ogni ora.
  - Se il timestamp di un sensore è uguale a quello già salvato, il dato non è ancora pronto: si riprova dopo 2 minuti, al massimo 2 volte, poi si rinuncia fino al ciclo successivo.
- **Timestamp:**
  - ogni sensore ha **il proprio** timestamp (per esempio la radiazione è più avanti di 15 minuti rispetto agli altri);
  - formato `dd/MM/yyyy HH:mm:ss`, in **ora locale** (confermato), convertito da `Europe/Rome` a UTC;
  - l'ora che si ripete al cambio d'ora di ottobre è ambigua: si prende la prima occorrenza e si registra un warning.
- **Salvataggio:** upsert con chiave `(device, metric, timestamp dell'osservazione)`, così le letture ripetute sono idempotenti.
- **Mappatura** (i valori arrivano come stringhe, `"-"` = mancante e si scarta):

  | Campo JSON | Metrica | Unità |
  |---|---|---|
  | `termo.value` | temperatura esterna | °C |
  | `igro.value` | umidità relativa esterna | % |
  | `radio.value` | radiazione solare | W/m² (presunto) |
  | `anemo.speed` | velocità del vento | m/s (`speed_label: "m-s"`) |
  | `anemo.dir` | direzione del vento | ° |
  | `pluvio.CUM??` | pioggia | mm |

- **TODO pioggia:** va verificato il significato di `CUM00` (ultimi 15 minuti? dall'inizio dell'ora? dalla mezzanotte?) e quindi quale campo usare. Il default è ricavare la pioggia per intervallo come differenza di una cumulata, gestendo il suo azzeramento.
- La direzione del vento si aggrega con la **media circolare** (media vettoriale), mai con la media aritmetica. La pioggia si aggrega con la **somma**.
- L'endpoint non è un'API documentata: se il formato cambia, il driver deve fallire in modo esplicito (log più alert), non salvare dati sbagliati.

### 3.4b Connessione internet

- Driver `internet-dns`: una richiesta DNS via UDP ogni 30 s, a turno su 1.1.1.1 e 8.8.8.8 (circa 150 byte, 0,4 MB al giorno).
- Metriche: latenza (ms), jitter (ms, differenza dalla misura precedente dello stesso server), richieste perse (0 o 100 per campione: la media è la percentuale), stato della linea (evento a ogni cambio).
- Linea assente: una richiesta persa più due verifiche immediate fallite (timeout 2 s ciascuna).
- Nessuna notifica Telegram: il driver risulta online anche con la linea assente. Non misura la velocità.

### 3.5 Validazione dei dati (tutte le sorgenti)

- Si scartano, con un warning nel log (al massimo uno ogni 10 minuti per metrica):
  - valori fuori dal range fisico configurato per la metrica, per esempio potenze oltre ±10 kW o temperature oltre i limiti;
  - contatori che diminuiscono, salvo un azzeramento esplicito (vedi sotto);
  - salti dei contatori impossibili, per esempio più di 10 kWh in 5 minuti.
- I contatori giornalieri dell'inverter (32114, 37784, 37786) si azzerano a mezzanotte secondo l'orologio dell'inverter: l'azzeramento è normale.
- Un dispositivo che non risponde produce un **buco** nei dati, mai uno zero.

---

## 4. Metriche calcolate

### 4.1 Tempo reale (ogni 10 s)

- **Consumo della casa** = `P_AC (32080) − P_rete (37113)`
  - 37113 è > 0 quando si immette in rete. La potenza della batteria (37765) **non va sommata**: è sul lato DC ed è già compresa nella P_AC.
  - Si salva come metrica, così non va ricalcolata a ogni query.
- **Flussi per il diagramma** (calcolati al volo, non salvati):
  - FV → casa / batteria / rete;
  - batteria → casa;
  - rete → casa.

### 4.2 Ogni minuto

- **Potenza di ciascuna stringa:** `P1 = V1 × I1`, `P2 = V2 × I2`.
- **Scostamento tra le stringhe** (le due stringhe sono identiche per numero di pannelli e orientamento):
  - `scostamento % = |P1 − P2| / max(P1, P2)`;
  - si calcola **solo** quando la potenza DC (32064) supera 500 W;
  - **anomalia** se lo scostamento supera il 60 % per almeno 30 minuti di fila (soglie configurabili; in origine 10 % per 15 minuti, ma un'ombra ricorrente su PV2 la faceva scattare ogni giorno di sole);
  - nella diagnostica si distingue lo scostamento ricorrente agli stessi orari, tipico di un'ombra, da quello costante, tipico di un guasto o di sporcizia.
- **Altro consumo** = media del minuto del consumo della casa − Σ medie dello stesso minuto dei sottocontatori (tutti i canali di Refoss e Shelly EM). Se un sottocontatore non ha letture nel minuto si usa l'ultima, purché non più vecchia di 2 min; altrimenti il minuto non viene calcolato. Il taglio a 0 si applica solo al risultato.

### 4.3 Giornalieri, mensili e annuali (dalle continuous aggregate)

I delta dei contatori si calcolano come ultimo − primo valore del periodo, sul giorno in `Europe/Rome` (giorni da 23 o 25 ore inclusi).

**Verificato il 2026-12-19 → variante B.** Sui dati del Pi (20 intervalli da 15 minuti senza buchi, batteria attiva: 2,08 kWh caricati, 2,14 kWh scaricati) la regressione dà Δ32114 ≈ 1,01·∫PV − 1,03·carica + 0,98·scarica, cioè l'uscita AC dell'inverter. Errore medio per intervallo: 0,006 kWh contro ∫32080 (uscita AC), 0,25 kWh contro ∫32064 (produzione FV). La produzione FV vera si ricava quindi integrando 32064.

**Variante A**: 32106 = produzione FV (default provvisorio, formule originali):
- `Consumo = Δprodotta − Δimmessa + Δprelevata − (Δcaricata − Δscaricata)`
- `Autoconsumo % = (Δprodotta − Δimmessa) / Δprodotta`
- `Autosufficienza % = (Consumo − Δprelevata) / Consumo`

**Variante B**: 32106 = uscita AC dell'inverter, che comprende la scarica della batteria:
- `Consumo = Δprodotta − Δimmessa + Δprelevata`
- `Produzione FV ≈ ∫ P_DC (32064) dt`
- `Autoconsumo % = (Produzione FV − Δimmessa) / Produzione FV`
- `Autosufficienza % = (Consumo − Δprelevata) / Consumo`

La variante si sceglie con un flag di configurazione (`yield_includes_battery`), così le aggregate si possono ricalcolare senza toccare il codice.

**Controlli incrociati** (in diagnostica viene segnalato uno scostamento oltre il 5 %):
- il consumo giornaliero calcolato deve essere vicino all'integrale del consumo istantaneo (§4.1);
- i Δ giornalieri dei totali di carica e scarica (37780, 37782) devono coincidere con i contatori giornalieri della batteria (37784, 37786).

**Altre metriche:**
- Cicli della batteria = `Δscaricata / capacità nominale` (capacità configurabile).
- Rendimento FV = `produzione / radiazione solare` della stazione, in kWh per kWh/m². Serve solo come indicatore relativo (per confrontare i giorni), non come performance ratio assoluto.
- Consumi dei carichi misurati (Shelly EM e Refoss EM06P), calcolati dai delta dei contatori di energia. "Non misurato" = consumo della casa − somma dei carichi (i circuiti si assumono separati).

---

### 4.4 Surplus fotovoltaico alla pompa di calore

Priorità: casa, poi batteria, poi pompa di calore. Parametri in `devices.yaml` (`surplus`), controllo ogni 30 s.

- **Parte** se per 10 minuti di fila ogni lettura dell'immissione supera 1,5 kW (circa il consumo della pompa di calore) e il SOC è almeno al 95 %.
- **Effetto:** ogni termostato in Programma e in riscaldamento passa alla temperatura del programma + 2 °C, al massimo 21,5 °C, con il comando a tempo (§3.3c). Un piano che ha già quella temperatura non si tocca. Se il comando scade e il surplus continua, si ripete.
- **Finisce**, dopo almeno 30 minuti, quando in media su 10 minuti la casa consuma più della produzione (la differenza verrebbe da batteria o rete), oppure se l'inverter non dà letture da 10 minuti: i termostati tornano al programma.
- **L'utente ha la precedenza:** un termostato già comandato a mano non si tocca; se annulla o cambia l'aumento, su quel piano non si ripete fino al giorno dopo.
- Con kilowatto fermo il comando scade da solo. Dopo un riavvio un aumento in corso si considera dell'utente e si lascia scadere.
- Ogni inizio e fine è un evento (`surplus.active`) e un messaggio Telegram (`notify`): all'inizio temperature richieste e attuali, immissione e SOC; alla fine durata, motivo e temperature. Un comando ripetuto alla scadenza non si notifica. In raffrescamento non fa nulla.

---

## 5. Salvataggio: TimescaleDB

### 5.1 Modello dei dati (estendibile)

Il modello è a tabelle strette, così un nuovo dispositivo o una nuova metrica non richiedono migrazioni dello schema. Le righe di `device` e `metric` vengono create o aggiornate all'avvio a partire da `config/devices.yaml`.

```sql
CREATE TABLE device (
  id     smallint PRIMARY KEY,
  code   text NOT NULL UNIQUE,        -- es. 'inverter', 'shelly-em', 'ht-camera', 'toscana'
  driver text NOT NULL,               -- 'huawei-modbus' | 'shelly-gen1-em' | 'shelly-gen1-ht' | 'toscana-cfr'
  name   text NOT NULL
);

CREATE TABLE metric (
  id        smallint PRIMARY KEY,
  device_id smallint NOT NULL REFERENCES device(id),
  code      text NOT NULL,            -- es. 'pv_power', 'grid_power', 'soc'
  unit      text,
  kind      text NOT NULL CHECK (kind IN ('gauge', 'counter', 'state')),
  agg       text NOT NULL CHECK (agg IN ('avg', 'sum', 'circular', 'delta', 'none')),
  UNIQUE (device_id, code)
);
```

- `kind` dice come si interpreta il valore.
- `agg` dice come lo aggregano le continuous aggregate (§5.4):
  - `avg` per i gauge;
  - `delta` per i counter;
  - `sum` per la pioggia;
  - `circular` per la direzione del vento;
  - `none` per gli stati.

**`measurement`: l'unica hypertable**, contiene tutte le serie numeriche:

```sql
CREATE TABLE measurement (
  time      timestamptz      NOT NULL,
  metric_id smallint         NOT NULL REFERENCES metric(id),
  value     double precision NOT NULL,
  UNIQUE (metric_id, time)            -- include 'time' (obbligatorio sulle hypertable); serve agli upsert
);
SELECT create_hypertable('measurement', by_range('time', INTERVAL '7 days'));

ALTER TABLE measurement SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'metric_id',
  timescaledb.compress_orderby   = 'time DESC'
);
SELECT add_compression_policy('measurement', INTERVAL '7 days');
SELECT add_retention_policy('measurement', INTERVAL '1 year');
```

- Chunk da 7 giorni: con circa 70.000 righe al giorno, gli indici di un chunk stanno comodamente in RAM sul Pi 4.
- La compressione scatta dopo 7 giorni, cioè solo su chunk già completi.
- Le scritture normali sono insert multi-riga (§5.2). Gli upsert (`INSERT … ON CONFLICT (metric_id, time) DO UPDATE`) servono solo per la Regione Toscana e riguardano sempre chunk recenti, non compressi.
- Da TimescaleDB 2.18 la compressione si chiama anche "columnstore" (`add_columnstore_policy`). Si usano i nomi adatti alla versione dell'immagine fissata nel compose (§11.2).

**`event`: tabella normale, non una hypertable.** Contiene stati e allarmi e si scrive solo quando il valore cambia, quindi poche righe all'anno. Una hypertable non porterebbe vantaggi.

```sql
CREATE TABLE event (
  time      timestamptz NOT NULL,
  metric_id smallint    NOT NULL REFERENCES metric(id),
  value     integer     NOT NULL,     -- codice grezzo (stato o bitfield degli allarmi)
  label     text,                     -- decodifica leggibile, es. 'In rete', 'Nessun allarme'
  PRIMARY KEY (metric_id, time)
);
```

Ordine di grandezza dei volumi:
- circa 70.000 righe al giorno, cioè circa 25 milioni all'anno;
- senza compressione circa 1,5–2 GB all'anno;
- con la compressione circa 10 volte meno.

### 5.2 Scrittura a blocchi (riduzione delle scritture sulla SD)

- Il collector tiene le letture in un **buffer in memoria** e le scrive con un'unica insert multi-riga (o `COPY`) **ogni 5 minuti**.
- **Flush anche su SIGTERM**: `stop_grace_period: 30s` nel compose.
- Se va via la corrente si perdono **al massimo 5 minuti** di dati. È un compromesso accettato.
- Se il DB non risponde, il buffer si conserva e si riprova al flush successivo. Oltre 1 ora di dati in coda si scartano i più vecchi, con un warning.
- **Tempo reale e buffer:**
  - le card e il diagramma in tempo reale leggono lo **stato in memoria**, non il DB;
  - i grafici che includono gli ultimi minuti uniscono i dati del DB con quelli del buffer non ancora scritti.

### 5.3 Compressione e conservazione

- Compressione dei chunk di `measurement` dopo **7 giorni** (policy in §5.1).
- Dati grezzi (10 s / 1 min): conservati **1 anno** (`add_retention_policy` su `measurement`).
- Continuous aggregate (§5.4): **senza retention policy**, quindi conservate per sempre. Su `agg_5m` e `agg_1h` si attiva la compressione dopo 30 giorni.
- `event`: conservata per sempre.

### 5.4 Continuous aggregate

| Aggregato | Gauge | Counter | Pioggia | Direzione del vento |
|---|---|---|---|---|
| `agg_5m` | avg, min, max | last − first (delta) | somma | media circolare |
| `agg_1h` | avg, min, max | last − first (delta) | somma | media circolare |
| `agg_1d` | avg, min, max | last − first (delta) | somma | media circolare |

Le tre aggregate sono continuous aggregate su `measurement`, che è la ragione per cui deve essere una hypertable. La funzione di aggregazione per ogni metrica si sceglie dal campo `metric.agg`.

- `agg_1d` usa `time_bucket('1 day', time, 'Europe/Rome')`.
- Refresh policy con un piccolo ritardo, per accogliere i dati arrivati con il flush a blocchi e gli upsert della Regione Toscana.
- I KPI giornalieri di §4.3 si calcolano in una vista sopra `agg_1d`.

### 5.5 Tuning di PostgreSQL per la SD (Pi 4, 4/8 GB)

```
shared_buffers = 512MB
effective_cache_size = 1536MB
work_mem = 16MB
synchronous_commit = off
wal_writer_delay = 10s
checkpoint_timeout = 30min
max_wal_size = 1GB
wal_compression = on
full_page_writes = on            # da non disattivare: protegge da corruzione
logging_collector = off
log_min_messages = warning
log_checkpoints = off
log_autovacuum_min_duration = -1
timescaledb.telemetry_level = off
```

---

## 6. Log al minimo

- Applicazione:
  - livello `warn` di default, configurabile (`LOG_LEVEL`);
  - nessun log per ogni lettura riuscita;
  - errori ripetuti limitati a un messaggio ogni 10 minuti per sorgente.
- Docker: `logging: driver: local, options: { max-size: "1m", max-file: "2" }` per tutti i container.
- Sistema operativo:
  - journald con `Storage=volatile` (oppure log2ram);
  - mount con `noatime`;
  - swap disattivato o su zram.

---

## 7. Backup

- **Ogni giorno alle 03:30**, eseguito dal container `app` (cron interno).
- **Sulla microSD**, nella cartella `backup/` del progetto, mentre i dati stanno sull'SSD: `pg_dump -Fc` in `backup/db/kilowatto-YYYY-MM-DD.dump`. Si scrive un file `.part`, rinominato solo a dump riuscito.
  - `pg_dump` deve avere la stessa major version del server.
- **Limite accettato:** i due dischi stanno nello stesso Pi. Una copia manuale ogni tanto su un PC copre furto, incendio e sovratensioni.
- **Conservazione:** 7 copie giornaliere e 4 settimanali (quelle della domenica). Le più vecchie vengono cancellate dallo script.
- Nessuna cifratura.
- **Configurazione:** insieme al dump si salva un archivio con `config/` e `.env`. Contiene segreti in chiaro: file leggibili solo dal proprietario (0600).
- **Ripristino documentato e provato almeno una volta:**
  1. container TimescaleDB con la **stessa versione dell'estensione**;
  2. `SELECT timescaledb_pre_restore();`
  3. `pg_restore`
  4. `SELECT timescaledb_post_restore();`
- Se il backup fallisce parte un alert Telegram (§9).

---

## 8. Interfaccia web

### 8.1 Requisiti generali

- Pagina **custom e responsive**, usabile da mobile e da desktop.
- Leggera:
  - **Svelte 5 + Vite**, compilato in file statici e servito dal backend Fastify;
  - grafici con **uPlot**;
  - diagramma dei flussi in SVG custom.
- **Tempo reale via SSE** (`/api/stream`): aggiornamento ogni 10 s.
- **Nessuna autenticazione.** Accesso dalla LAN e da fuori casa tramite **Tailscale**, installato sull'host. Nessun port forwarding sul router.
- Lingua: italiano.
- I dati del FV vanno **interpretati e correlati**, non mostrati come elenchi di serie.

### 8.2 Viste

1. **Ora** (home):
   - diagramma animato dei flussi: FV → casa / batteria / rete, batteria → casa, rete → casa, con i valori in W;
   - SOC della batteria;
   - card con consumo, produzione, rete e temperature (interna ed esterna);
   - interruttore della luce esterna (§3.3b);
   - un **banner** quando il prelievo dalla rete si avvicina alla soglia (§9).
2. **Oggi**:
   - curve sovrapposte di produzione e consumo, con aree colorate per autoconsumo, immissione e prelievo;
   - carica e scarica della batteria e andamento del SOC;
   - KPI del giorno: prodotto, consumato, immesso, prelevato, autoconsumo %, autosufficienza %.
3. **Periodi** (mese e anno):
   - barre giornaliere o mensili di produzione e consumo;
   - KPI del periodo e cicli della batteria;
   - confronto con lo stesso periodo dell'anno precedente, quando ci sono dati.
4. **Consumi**:
   - ripartizione tra pompa di calore, lavatrice+asciugatrice e altro (in futuro boiler, induzione e prese);
   - profilo orario medio.
5. **Impianto** (diagnostica):
   - confronto tra le stringhe, con evidenza degli scostamenti ricorrenti o costanti;
   - rendimento FV rispetto alla radiazione della stazione;
   - temperatura dell'inverter;
   - storico di stati e allarmi;
   - impostazioni della batteria (SOC massimo e minimo, modalità di lavoro).
6. **Clima e correlazioni**:
   - temperatura e umidità interne ed esterne;
   - consumo della pompa di calore rispetto alla temperatura esterna (gradi giorno);
   - produzione rispetto alla radiazione.
7. **Storico**: selettore di intervallo libero, con aggregazione automatica in base all'ampiezza: grezzi fino a 6 h, 5 min fino a 7 giorni, 1 h fino a 3 mesi, oltre 1 giorno.

Stato del sistema (in un angolo di ogni pagina): ultimo dato ricevuto da ogni dispositivo, sorgenti offline, esito dell'ultimo backup.

### 8.3 API (indicativa)

| Metodo | Percorso | Uso |
|---|---|---|
| GET | `/api/live` | snapshot dello stato in memoria |
| GET | `/api/stream` | SSE con lo stato in tempo reale |
| GET | `/api/series?metrics=…&from=…&to=…&step=auto` | serie storiche (DB + buffer) |
| GET | `/api/kpi?period=day\|month\|year&date=…` | KPI di un periodo |
| GET | `/api/events?from=…&to=…[&metric=…]` | stati e allarmi (al massimo 500) |
| POST | `/api/relay/<code>` con `{"on": true\|false}` | accende o spegne un relè; solo da LAN o Tailscale |
| POST | `/api/thermostat/<code>` con `{"setpoint": 20.5}` o `{"resume": true}` | temperatura a tempo, o ritorno al programma; solo da LAN o Tailscale |
| GET | `/api/health` | stato di collector, DB e backup (usato anche dall'healthcheck) |
| GET | `/ingest/ht` | push dello Shelly H&T (§3.3) |

---

## 9. Alert Telegram

Bot Telegram con token e chat id in `.env`. Ogni regola ha soglia, isteresi e cooldown configurabili.

| Alert | Condizione (default) | Comportamento |
|---|---|---|
| **Prelievo dalla rete eccessivo** (rischio che il contatore stacchi) | `37113 < −3500 W` per 2 letture consecutive (circa 20 s) | notifica immediata con il consumo della casa e i **carichi attivi** (pompa di calore, lavatrice+asciugatrice) per decidere cosa spegnere; promemoria ogni 5 min finché dura; messaggio di rientro quando `37113 > −3300 W` per 1 min |
| Allarme dell'inverter | un bit qualsiasi di 32008–32010 attivo | notifica quando compare e quando rientra |
| Stato dell'inverter anomalo | 32089 fuori dall'elenco degli stati normali (configurabile, da definire in implementazione) | notifica quando cambia |
| Stringhe sbilanciate | §4.2 | una notifica al giorno al massimo |
| Dispositivo offline | inverter, Shelly EM, Refoss o Shelly 1PM senza dati per 10 min; H&T senza report per 30 min; termostati Vimar senza dati per 60 min; Regione Toscana: 3 cicli consecutivi falliti | notifica alla caduta e al ritorno |
| Backup fallito | esito negativo del job | notifica |
| Spazio disco | meno del 15 % libero | una notifica al giorno al massimo |
| Tensione alta | media su 10 min della tensione all'inverter (32066) > 250 V | notifica all'ingresso e al rientro (sotto 248 V); la protezione 59.S1 della CEI 0-21 stacca l'inverter oltre 253 V di media su 10 min |
| Tensione bassa | media su 10 min della tensione al contatore (37101) < 207 V (230 V − 10 %) | notifica all'ingresso e al rientro (sopra 209 V) |
| Avvio dell'applicazione | ogni avvio (tabella `app_run`: `stopped_at` scritto solo dall'arresto ordinato) | arresto ordinato: ora e durata del fermo; arresto improvviso (blackout, crash): ultimo dato salvato e durata stimata. Ora di avvio = ora di Telegram − uptime del processo; invio ripetuto (10 s … 5 min, al massimo 24 h) finché Telegram non è raggiungibile. Dal terzo avvio in un'ora: un avviso, poi silenzio |

Non c'è un alert sul SOC basso: la batteria arriva al minimo (5 %) ogni notte, quindi scatterebbe sempre.

---

## 10. Orario e fusi orari

- Tutti i timestamp si salvano in **UTC** (`timestamptz`). Le aggregazioni e la visualizzazione usano `Europe/Rome`.
- Il Raspberry Pi 4 **non ha un RTC**: dopo un blackout l'ora è sbagliata finché NTP non si sincronizza.
  - Sull'host si abilita `systemd-time-wait-sync`, e `docker.service` parte dopo `time-sync.target`.
  - Come ulteriore garanzia, il collector rifiuta di salvare finché l'ora di sistema è precedente alla data di build dell'immagine.

---

## 11. Deploy

### 11.1 Hardware e sistema operativo

- **Raspberry Pi 4** (4/8 GB) con alimentatore ufficiale da 5,1 V e 3 A.
- **Raspberry Pi OS Lite 64 bit**: l'immagine TimescaleDB arm64 lo richiede.
- **Archiviazione:**
  - **per ora su SD**, con tutto il tuning anti-usura (§5.5, §6);
  - **poi su SSD**: SATA da 2,5" (120–250 GB, per esempio Crucial MX500 o Samsung 870 EVO) con adattatore USB 3 UASP (chip ASMedia ASM1153E o ASM235CM; evitare JMicron JMS578 e JMS567), collegato a una porta USB 3, con **avvio dell'intero OS da SSD** (EEPROM aggiornata, boot order USB).
- **Rete:**
  - IP fisso per il Pi (lo Shelly H&T lo chiama);
  - IP fissi per Shelly EM, Shelly H&T e Shelly 1PM;
  - Tailscale sull'host.

### 11.2 Docker Compose

- **`timescaledb`**:
  - immagine `timescale/timescaledb` (pg16, arm64), con versione fissata;
  - volume dei dati come **bind mount** su un percorso configurabile da `.env` (`DATA_DIR`);
  - configurazione di §5.5;
  - healthcheck con `pg_isready`.
- **`app`**: un unico processo Node.js / TypeScript che contiene:
  - i collector;
  - il buffer e il writer;
  - le API e l'interfaccia;
  - gli alert;
  - il cron del backup.

  L'immagine contiene anche `postgresql-client` (stessa major del server). Il container:
  - pubblica la porta **3000** in HTTP, per l'interfaccia e per `/ingest/ht`;
  - ha un healthcheck su `/api/health`;
  - dipende da `timescaledb` (healthy).
- Per entrambi: `restart: unless-stopped`, logging come in §6, `stop_grace_period: 30s`.

### 11.3 Migrazione dalla SD all'SSD

1. `docker compose down`, che esegue il flush del buffer.
2. Clonare il sistema sull'SSD, oppure installare da zero e copiare `DATA_DIR`, `.env` e `config/`.
3. Configurare l'avvio da USB e riavviare.
4. `docker compose up -d` e verificare i dati e `/api/health`.

---

## 12. Riepilogo dei TODO aperti

| # | Cosa | Chi | Impatto |
|---|---|---|---|
| 1 | Capire cosa misura 32114/32106 (uscita AC o produzione FV), confrontandolo con FusionSolar | utente | scelta della variante A o B (§4.3), autoconsumo e autosufficienza |
| 2 | Significato di `CUM00` e degli altri campi di pioggia | utente / implementazione | calcolo della pioggia per intervallo (§3.4) |
| 3 | Unità della radiazione (presunta W/m²) | implementazione | rendimento FV |
| 4 | Configurare il report URL sull'H&T (*External power supply* già attivato; verificare `external_power: 1`) | utente | push dei dati della camera |
| 5 | Sostituire l'H&T con un sensore sempre acceso (facoltativo) | utente | lettura continua della camera |
| 6 | Unit id Modbus ed elenco degli stati normali dell'inverter | implementazione | connessione e alert |
| 7 | Bot Telegram, IP fissi nel DHCP | utente | alert, backup, push dell'H&T |
| 8 | Acquisto dell'SSD e migrazione | utente | durata del sistema |

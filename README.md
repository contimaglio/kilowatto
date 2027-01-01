# kilowatto

Monitoraggio energetico di casa su Raspberry Pi 4. Legge i dati da:
- inverter Huawei SUN2000 con batteria e smart meter (Modbus TCP);
- Shelly EM (lavatrice e asciugatrice, pompa di calore);
- Shelly H&T (camera);
- Shelly 1PM (luce esterna, che si può accendere e spegnere dall'interfaccia);
- termostati Vimar 02912 dei due piani, dal cloud Vimar View;
- TV LG webOS (accesa o spenta, app in uso, ore al giorno);
- stazione meteo della Regione Toscana.

I dati vengono salvati in TimescaleDB. Un'interfaccia web responsive mostra flussi, KPI, consumi, diagnostica dell'impianto e correlazioni col meteo, e gli alert arrivano su Telegram. Il backup giornaliero va sulla microSD, separata dall'SSD dei dati.

Le specifiche complete sono in [specs.md](specs.md).

```
┌──────────────── Raspberry Pi 4 ────────────────┐
│  app (Node.js)                timescaledb      │
│  ├─ collector  ──buffer 5 min──▶ measurement   │
│  ├─ API + UI :3000             continuous agg. │
│  ├─ alert ─▶ Telegram                          │
│  └─ backup 03:30 ─▶ microSD (backup/)          │
└────────────────────────────────────────────────┘
   ▲ Modbus 6607   ▲ HTTP poll   ▲ push /ingest/ht   ▲ JSON
   inverter        Shelly EM     Shelly H&T          Regione Toscana
```

---

## 1. Preparare il Raspberry Pi

### 1.1 Sistema operativo
1. Con Raspberry Pi Imager installa **Raspberry Pi OS Lite (64 bit)**: l'immagine TimescaleDB esiste solo per arm64. Nelle opzioni abilita SSH, imposta utente e Wi-Fi o rete cablata (meglio la rete cablata).
2. Nel router prenota un **IP fisso** per il Pi, lo Shelly EM e lo Shelly H&T. Il Pi deve avere un IP fisso perché è l'H&T a chiamarlo.
3. Aggiorna il sistema:
   ```sh
   sudo apt update && sudo apt full-upgrade -y && sudo reboot
   ```

### 1.2 Docker e Tailscale
```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER      # poi esci e rientra
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```
Da fuori casa l'interfaccia si raggiunge con `http://<nome-tailscale-del-pi>:3000`. **Non inoltrare la porta 3000 dal router**: l'interfaccia non ha autenticazione.

### 1.3 Ridurre le scritture sulla SD (spec §6)
Su SD questi passi sono obbligatori; su SSD sono comunque consigliati.

**Log di sistema solo in RAM:**
```sh
sudo mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=volatile\nRuntimeMaxUse=30M\n' | sudo tee /etc/systemd/journald.conf.d/volatile.conf
sudo systemctl restart systemd-journald
```

**`noatime`:** controlla che in `/etc/fstab` la partizione `/` abbia `noatime` tra le opzioni. Su Raspberry Pi OS c'è già di solito.

**Swap:**
- su Raspberry Pi OS *trixie* lo swap è già su zram;
- su *bookworm* disattiva lo swapfile su SD e usa zram:
  ```sh
  sudo dphys-swapfile swapoff && sudo systemctl disable dphys-swapfile
  sudo apt install -y zram-tools
  ```

**Log dei container:** sono già limitati dal compose (`driver: local`, 1 MB × 2).

### 1.4 Orologio: avviare Docker dopo la sincronizzazione NTP
Il Pi 4 non ha un orologio con batteria tampone. Dopo un blackout l'ora resta sbagliata finché NTP non si sincronizza. L'app scarta comunque i dati con un orologio palesemente sbagliato, ma conviene far partire Docker dopo la sincronizzazione, con un limite di 3 minuti nel caso manchi internet:
```sh
sudo systemctl enable systemd-time-wait-sync
sudo mkdir -p /etc/systemd/system/systemd-time-wait-sync.service.d /etc/systemd/system/docker.service.d
printf '[Service]\nTimeoutStartSec=180\n' | sudo tee /etc/systemd/system/systemd-time-wait-sync.service.d/timeout.conf
printf '[Unit]\nWants=time-sync.target\nAfter=time-sync.target\n' | sudo tee /etc/systemd/system/docker.service.d/10-time-sync.conf
sudo systemctl daemon-reload
```

---

## 2. Installare kilowatto

```sh
git clone <url-del-repository> ~/kilowatto     # oppure copia la cartella
cd ~/kilowatto
cp .env.example .env
nano .env                                      # IP, password del DB, Telegram, ...
nano config/devices.yaml                       # controlla dispositivi e soglie
mkdir -p data/postgres                         # se DATA_DIR punta altrove: mkdir -p <DATA_DIR>/postgres
docker compose up -d --build
```

La prima build sul Pi richiede qualche minuto. Al primo avvio:
- l'app crea lo schema del database (hypertable, continuous aggregate, policy);
- l'app inizia a leggere i dispositivi.

**Verifica:**
- `http://<ip-pi>:3000` mostra l'interfaccia. Il menu **Sistema**, in alto a destra, mostra lo stato di ogni dispositivo.
- `http://<ip-pi>:3000/api/health` risponde con `200`.
- `docker compose logs -f app` mostra gli errori. Per il primo avvio può servire `LOG_LEVEL=info` in `.env`, seguito da `docker compose up -d`.

**Inverter:** se il log riporta errori Modbus, prova `INVERTER_UNIT_ID=1` (oppure `0`) e riavvia con `docker compose up -d`.

### 2.1 Variabili principali di `.env`

| Variabile | Significato |
|---|---|
| `INVERTER_HOST`, `INVERTER_PORT`, `INVERTER_UNIT_ID` | Modbus TCP dell'inverter (porta 6607) |
| `SHELLY_EM_HOST` | IP dello Shelly EM |
| `REFOSS_HOST` | IP del Refoss EM06P |
| `SHELLY_LIGHT_HOST` | IP dello Shelly 1PM della luce esterna |
| `VIMAR_EMAIL`, `VIMAR_PASSWORD` | account dell'app View, per i termostati |
| `LG_TV_HOST`, `LG_TV_KEY` | IP della TV LG e chiave di abbinamento (§3.6) |
| `PGPASSWORD` | password del database: sceglila tu, prima del primo avvio |
| `DATA_DIR` | cartella dei dati di PostgreSQL sull'host (vedi §6) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | alert; se vuoti, gli alert finiscono solo nel log |
| `BACKUP_ENABLED` | backup giornaliero nella cartella `backup/` (vedi §5) |
| `LOG_LEVEL` | `warn` di default |

`.env` contiene segreti: **non va in git**. È incluso nel backup (§5), quindi anche la cartella `backup/` va trattata come riservata.

### 2.2 `config/devices.yaml`
Contiene i dispositivi, il flag dei KPI e le soglie degli alert. Ogni voce ha un `code`, che identifica il dispositivo nel database: **non cambiarlo dopo il primo avvio**. Un nuovo Shelly dello stesso tipo si aggiunge con una nuova voce, senza toccare il codice. Dopo ogni modifica: `docker compose restart app`.

---

## 3. Configurare i dispositivi

### 3.1 Shelly H&T (Gen1)
Il dispositivo dorme e si sveglia circa ogni 10 minuti, quindi è lui a inviare i dati. Dall'interfaccia web dell'H&T:
1. **Settings → Sensor → External power supply**: attivo (già fatto).
2. **Actions → Report sensor values**: abilitato, URL `http://<ip-pi>:3000/ingest/ht`. Il dispositivo aggiunge da solo `?hum=..&temp=..&id=..`.
3. Soglie a 0,5 °C e 1 % RH; periodo di sleep a 1 h, come ripiego.
4. Controlla in `http://192.168.77.107/settings` che risulti `"external_power": 1`.

Dopo il primo report, nel menu **Sistema** la camera risulta online. Il campo `shelly_id` in `devices.yaml` deve coincidere con l'`id` inviato (`shellyht-D46C67`).

### 3.2 Shelly EM (Gen1)
Basta che risponda su `http://<ip>/status`. In `devices.yaml`, `index` è il canale fisico (0 = "canale 1" nell'app Shelly):
- canale 0 = forno;
- canale 1 = lavatrice e asciugatrice.

### 3.3 Refoss EM06P
Basta che risponda su `http://<ip>/rpc/Refoss.Status.Get`. Imposta `REFOSS_HOST` in `.env` e prenota l'IP nel DHCP.
- In `devices.yaml` ogni canale si indica con l'etichetta della pinza (`A1`…`C2`). Se una potenza risulta negativa quando il carico è acceso, aggiungi `invert: true` a quel canale.
- Il `code` della pompa di calore deve contenere `heatpump`: la vista Clima lo usa per la correlazione con i gradi giorno.
- Lascia **disattivata** la password locale: il driver non la gestisce.
- Sicurezza: dall'app Refoss disattiva l'access point del dispositivo (`Refoss_EM06P_…`). È aperto, senza password, e chi lo raggiunge può riconfigurare il dispositivo.

### 3.4 Shelly 1PM (luce esterna)
Basta che risponda su `http://<ip>/status`. Imposta `SHELLY_LIGHT_HOST` in `.env` e prenota l'IP nel DHCP.
- L'interruttore è nella vista **Ora**. Lo può usare chiunque raggiunga l'interfaccia (LAN o Tailscale).
- Gli orari si cambiano dall'app Shelly: kilowatto non li tocca. Un comando manuale vale fino alla regola successiva.
- Lascia **disattivata** la password locale: il driver non la gestisce.

### 3.5 Termostati Vimar
Imposta `VIMAR_EMAIL` e `VIMAR_PASSWORD` in `.env` (password tra virgolette singole se contiene `#` o spazi). In `devices.yaml`, `thermostat` è il nome che il termostato ha nell'app View: se lo cambi lì, cambialo anche qui.
- Passano dal cloud Vimar con un'API non ufficiale: senza internet kilowatto non li vede, ma continuano a regolare da soli.
- Nella vista **Clima** si può chiedere una temperatura a tempo; poi il termostato torna al programma. La durata si cambia dall'app View.
- A ogni riavvio di kilowatto Vimar può inviare un'email di nuovo accesso.
- **Surplus fotovoltaico:** con la batteria carica e un'immissione che dura, kilowatto alza di 2 °C la temperatura richiesta. Soglie e interruttore (`enabled`) sono in `devices.yaml`, sezione `surplus`. Per annullarlo fino al giorno dopo: "Torna al programma" nella vista Clima.

### 3.6 TV LG (webOS)
1. Prenota l'IP della TV nel DHCP e imposta `LG_TV_HOST` in `.env`, poi `docker compose up -d`.
2. Con la TV accesa e il telecomando a portata di mano:
   ```sh
   docker compose exec app node dist/index.js tv-pair
   ```
   Accetta la richiesta sullo schermo entro 60 secondi.
3. Copia la riga `LG_TV_KEY=...` in `.env` e ripeti `docker compose up -d`.

- kilowatto salva quando la TV è accesa e quale app o ingresso è in uso, non cosa viene guardato. Lo vede chiunque raggiunga l'interfaccia (LAN o Tailscale).
- Lo storico delle app si cancella dopo `app_history_days` giorni (30, in `devices.yaml`); le copie nei backup restano finché ci sono i backup.
- La chiave permette solo letture, non comandi, ma può leggere anche il canale in uso: trattala come una password.
- Una TV spenta e una scollegata dalla rete non si distinguono: entrambe risultano "Spenta".

---

## 4. Alert su Telegram

1. Su Telegram scrivi a **@BotFather** → `/newbot` e copia il token.
2. Manda un messaggio qualsiasi al nuovo bot, poi apri `https://api.telegram.org/bot<TOKEN>/getUpdates` e copia `chat.id`.
3. In `.env` imposta `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`, poi `docker compose up -d`.
4. **Prova:** menu **Sistema** → **Invia notifica di prova** (al massimo una al minuto), oppure da terminale:
   ```sh
   docker compose exec app node dist/index.js telegram-test
   ```
   Se l'invio fallisce viene mostrato il motivo indicato da Telegram, per esempio `Unauthorized` (token errato) o `chat not found` (chat id errato, oppure al bot non è mai stato scritto).

**Alert attivi** (le soglie sono in `devices.yaml`):
- prelievo dalla rete oltre 3,5 kW, con l'elenco dei carichi accesi;
- allarmi e stato anomalo dell'inverter;
- scostamento tra le stringhe oltre il 60 % per 30 minuti (solo guasti grossi: un'ombra ricorrente su PV2 supera già il 50 %);
- dispositivo offline;
- backup fallito;
- disco quasi pieno;
- avvio di kilowatto: dice se prima c'è stato un arresto ordinato o uno improvviso (blackout, crash) e per quanto tempo è rimasto fermo. Se manca anche internet, il messaggio parte quando la rete torna. Dalla terza ripartenza in un'ora arriva un solo avviso, poi niente fino a quando non si stabilizza.

---

## 5. Backup sulla microSD

Ogni notte alle 03:30 l'app salva nella cartella `backup/` del progetto:

```
backup/db/kilowatto-AAAA-MM-GG.dump                    database (pg_dump -Fc)
backup/config/kilowatto-config-AAAA-MM-GG.tar.gz       config/ e .env
```

Conserva 7 copie giornaliere e 4 domenicali. Con i dati sull'SSD (`DATA_DIR`, §6.2) e il progetto sulla microSD, le copie stanno su un disco diverso dai dati.

- Si attiva con `BACKUP_ENABLED=true` in `.env`, poi `docker compose up -d`.
- Prova: `docker compose exec app node dist/index.js backup`, che deve stampare `"ok":true`. Se dà `permission denied`: `sudo chown -R 1000:1000 backup` (l'app gira come utente 1000).
- L'esito dell'ultimo backup è visibile nel menu **Sistema**. Se un backup fallisce arriva un alert.
- L'archivio della configurazione contiene `.env`, quindi le password in chiaro: i file sono leggibili solo dall'utente 1000.

**Copia fuori dal Pi.** I due dischi stanno nello stesso Pi: una sovratensione, un furto o un incendio li colpisce entrambi. Ogni tanto copia la cartella su un PC, per esempio:
```sh
scp -r <utente>@<ip-pi>:kilowatto/backup ./kilowatto-backup
```

### 5.1 Ripristino
Il server deve avere **la stessa versione di TimescaleDB** del backup: è fissata nel compose, `2.32.3-pg16`.

```sh
cd ~/kilowatto
docker compose stop app
DUMP=backup/db/kilowatto-AAAA-MM-GG.dump

# database vuoto (ATTENZIONE: cancella i dati attuali)
docker compose exec -T timescaledb psql -U kilowatto -d postgres \
  -c "DROP DATABASE IF EXISTS kilowatto;" -c "CREATE DATABASE kilowatto;"
docker compose exec -T timescaledb psql -U kilowatto -d kilowatto \
  -c "CREATE EXTENSION IF NOT EXISTS timescaledb;" -c "SELECT timescaledb_pre_restore();"

docker compose exec -T timescaledb pg_restore -U kilowatto -d kilowatto --no-owner < "$DUMP"

docker compose exec -T timescaledb psql -U kilowatto -d kilowatto -c "SELECT timescaledb_post_restore();"
docker compose start app
```
- Sostituisci `kilowatto` con i valori di `PGUSER` e `PGDATABASE`, se li hai cambiati.
- Un messaggio su `extension "timescaledb" already exists` durante `pg_restore` è normale.
- Per recuperare `config/` e `.env`, **sovrascrivendo quelli attuali**: `tar -xzf backup/config/kilowatto-config-AAAA-MM-GG.tar.gz -C ~/kilowatto`.

**Prova il ripristino almeno una volta**, per esempio su un PC con Docker: un backup mai ripristinato non è un backup.

---

## 6. Passare dalla SD all'SSD

Hardware consigliato: SSD SATA da 2,5" (Crucial MX500 o Samsung 870 EVO) con adattatore USB 3 UASP (chip ASMedia ASM1153E o ASM235CM), su una porta USB 3 blu. Provato anche: Lexar NS100 mSATA con adattatore Realtek RTL9201 (234 MB/s in scrittura, 318 MB/s in lettura; per SMART serve `smartctl -d sat`).

Ci sono due strade:
- **(A) solo i dati sull'SSD**: il sistema resta sulla SD, che viene scritta poco. È la più semplice;
- **(B) tutto il sistema sull'SSD**, con avvio da USB.

### 6.1 Preparare l'SSD
Controlla prima che `lsblk` mostri l'SSD come `sda` e la SD come `mmcblk0`: la formattazione **cancella tutto** su `sda`.
```sh
sudo smartctl -a /dev/sda                 # deve dire PASSED; con alcuni adattatori serve -d sat
sudo parted /dev/sda --script mklabel gpt mkpart primary ext4 0% 100%
sudo mkfs.ext4 -L ssd /dev/sda1
sudo tune2fs -m 1 /dev/sda1               # disco solo per dati: 1% riservato a root invece del 5%
sudo mkdir -p /mnt/ssd
UUID=$(sudo blkid -s UUID -o value /dev/sda1)
echo "UUID=$UUID /mnt/ssd ext4 defaults,noatime,nofail 0 2" | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount -a && df -h /mnt/ssd
```

**TRIM:** `sudo fstrim -v /mnt/ssd` deve stampare i GiB liberati. Se riesce, attiva la pulizia settimanale con `sudo systemctl enable --now fstrim.timer`. Se dà "discard operation is not supported", l'adattatore blocca il TRIM e serve una regola udev.

### 6.2 (A) Spostare solo i dati
1. `docker compose down`: l'app svuota il buffer sul DB prima di uscire.
2. Copia i dati, conservando proprietari e permessi (la cartella `postgres` appartiene all'utente del container):
   ```sh
   sudo mkdir -p /mnt/ssd/kilowatto
   sudo rsync -aHAX --info=progress2 ./data/ /mnt/ssd/kilowatto/
   ```
3. In `.env` imposta `DATA_DIR=/mnt/ssd/kilowatto`.
4. `docker compose up -d`, poi verifica `docker compose ps` (timescaledb *healthy*), `/api/health` e i grafici storici.
5. Dopo qualche giorno senza problemi, togli la vecchia copia: `sudo mv data data.sd-old`, e più avanti `sudo rm -rf data.sd-old`.

**Se l'SSD non si monta.** Con `nofail` in fstab il Pi parte anche senza SSD, e `/mnt/ssd` resta una cartella vuota sulla SD. Il compose monta `DATA_DIR` con `create_host_path: false`: se `/mnt/ssd/kilowatto/postgres` non esiste, Docker rifiuta di avviare i container di kilowatto invece di creare la cartella sulla SD, dove Postgres inizializzerebbe un database vuoto. Gli altri container sul Pi (per esempio AdGuard) partono normalmente. Te ne accorgi perché l'interfaccia web non risponde e non arriva la notifica di avvio su Telegram. Ricollegato l'SSD: `sudo mount -a && docker compose up -d`.

Non usare `RequiresMountsFor=/mnt/ssd` su `docker.service`: bloccherebbe **tutti** i container, compreso un eventuale DNS di casa.

### 6.3 (B) Tutto il sistema sull'SSD
1. `docker compose down`.
2. Clona l'intera SD sull'SSD (*SD Card Copier*, oppure `rpi-clone`), oppure installa il sistema da zero sull'SSD e copia `~/kilowatto`: la cartella `DATA_DIR`, `.env`, `config/` e `backup/`. Attenzione: così dati e backup finiscono sullo stesso disco; copia `backup/` altrove (§5).
3. Configura l'avvio da USB: `sudo rpi-eeprom-update -a`, poi `sudo raspi-config` → *Advanced* → *Boot Order* → *USB Boot*.
4. Se i dati stanno su un altro percorso, aggiorna `DATA_DIR` in `.env`.
5. `docker compose up -d` e verifica `/api/health` e i grafici storici.

---

## 7. Manutenzione

| Cosa | Comando |
|---|---|
| Aggiornare il software | `git pull && docker compose up -d --build` |
| Log dell'app | `docker compose logs -f --tail 200 app` |
| Stato dei container | `docker compose ps` |
| Backup manuale | `docker compose exec app node dist/index.js backup` |
| Notifica Telegram di prova | `docker compose exec app node dist/index.js telegram-test` |
| Console SQL | `docker compose exec timescaledb psql -U kilowatto` |
| Riavvio dopo una modifica a `devices.yaml` | `docker compose restart app` |

- Lo spegnimento (`docker compose down`, oppure il riavvio del Pi) scrive su disco il buffer degli ultimi minuti. In caso di blackout si perdono **al massimo 5 minuti** di dati (`FLUSH_INTERVAL_SEC`).
- Prima di aggiornare TimescaleDB fai un backup, poi cambia il tag nel compose ed esegui `ALTER EXTENSION timescaledb UPDATE;`.

---

## 8. Sviluppo

Requisiti: Node.js 24 e Docker.

```sh
npm install
npm run typecheck      # tsc (app) + svelte-check (web)
npm test               # test unitari (vitest)
npm run build          # web → app/public, app → app/dist
```

**Esecuzione locale:**
1. Avvia solo il database, pubblicando la porta 5432 con un file `docker-compose.override.yml` che non va in git:
   ```yaml
   services:
     timescaledb:
       ports: ["127.0.0.1:5432:5432"]
   ```
   poi `mkdir -p data/postgres && docker compose up -d timescaledb`.
2. Avvia il backend con `npm run dev -w app`, impostando prima le variabili `PGHOST=localhost`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `DEVICES_FILE=../config/devices.yaml`, `CONFIG_DIR=../config` e `PUBLIC_DIR=public`, più gli IP dei dispositivi.
3. Avvia il frontend con `npm run dev -w web`: Vite gira su `:5173` e inoltra `/api` al backend su `:3000`.

**Struttura del repository:**
- `app/`:
  - `src/`: backend con driver, store, calcoli, query, API, alert e backup;
  - `migrations/`: schema SQL;
  - `test/`.
- `web/`: frontend in Svelte 5 + Vite + uPlot.
- `config/devices.yaml`: dispositivi e soglie.
- `docker/`, `Dockerfile`, `docker-compose.yml`.

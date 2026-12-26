/**
 * Sonda minimale: una richiesta DNS via UDP (circa 60 byte in uscita e 90 in arrivo) e il tempo di
 * risposta. Non serve il ping (permessi, programma esterno) e non si apre una connessione TCP.
 */
import { randomInt } from 'node:crypto';
import dgram from 'node:dgram';

const HEADER_LEN = 12;

/** Richiesta DNS di tipo A per `name`. */
export function buildQuery(id: number, name: string): Buffer {
  const header = Buffer.alloc(HEADER_LEN);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0x0100, 2); // recursion desired
  header.writeUInt16BE(1, 4); // una domanda
  const labels = name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l, 'ascii')]));
  return Buffer.concat([header, ...labels, Buffer.from([0, 0, 1, 0, 1])]); // fine nome, tipo A, classe IN
}

/** Una risposta qualsiasi alla nostra richiesta (anche con un codice di errore) prova che la linea funziona. */
export function isReplyTo(id: number, msg: Buffer): boolean {
  return msg.length >= HEADER_LEN && msg.readUInt16BE(0) === id && (msg[2]! & 0x80) !== 0;
}

/** Tempo di risposta in ms, oppure null se la richiesta è andata persa. Non lancia mai errori. */
export type Probe = (server: string, name: string, timeoutMs: number) => Promise<number | null>;

export const dnsProbe = (server: string, name: string, timeoutMs: number, port = 53): Promise<number | null> =>
  new Promise((resolve) => {
    const id = randomInt(0x10000);
    const sock = dgram.createSocket('udp4');
    let start = 0;
    let done = false;
    const finish = (ms: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.close();
      resolve(ms);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.on('error', () => finish(null)); // rete irraggiungibile, porta chiusa
    sock.on('message', (msg) => {
      if (isReplyTo(id, msg)) finish(performance.now() - start);
    });
    // Socket "connesso": il sistema scarta i pacchetti che non arrivano da quel server.
    sock.connect(port, server, () => {
      if (done) return;
      start = performance.now();
      sock.send(buildQuery(id, name), (err) => {
        if (err) finish(null);
      });
    });
  });

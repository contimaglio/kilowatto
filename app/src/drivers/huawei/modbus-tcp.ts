/**
 * Client Modbus TCP minimale: solo lettura di holding register (funzione 0x03).
 * Le richieste sono serializzate (una alla volta): l'inverter Huawei accetta un solo client
 * e non gestisce bene richieste concorrenti.
 */
import net from 'node:net';

export class ModbusError extends Error {
  constructor(
    message: string,
    readonly exceptionCode?: number,
  ) {
    super(message);
    this.name = 'ModbusError';
  }
}

const EXCEPTIONS: Record<number, string> = {
  1: 'funzione non supportata',
  2: 'indirizzo non valido',
  3: 'valore non valido',
  4: 'errore del dispositivo',
  5: 'acknowledge',
  6: 'dispositivo occupato',
  10: 'gateway: percorso non disponibile',
  11: 'gateway: il dispositivo non risponde',
};

export interface ModbusTcpOptions {
  host: string;
  port: number;
  unitId: number;
  timeoutMs: number;
  /** Pausa dopo la connessione prima della prima richiesta (Huawei: ~1 s). */
  connectDelayMs: number;
  /** Pausa tra due richieste consecutive. */
  requestDelayMs: number;
}

interface Pending {
  tid: number;
  resolve: (regs: number[]) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ModbusTcpClient {
  private socket: net.Socket | null = null;
  private rx = Buffer.alloc(0);
  private tid = 0;
  private pending: Pending | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: ModbusTcpOptions) {}

  get connected(): boolean {
    return this.socket !== null && !this.socket.destroyed;
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await new Promise<void>((resolve, reject) => {
      const sock = net.createConnection({ host: this.opts.host, port: this.opts.port });
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new ModbusError(`timeout di connessione a ${this.opts.host}:${this.opts.port}`));
      }, this.opts.timeoutMs);
      sock.once('connect', () => {
        clearTimeout(timer);
        sock.setNoDelay(true);
        sock.setKeepAlive(true, 30_000);
        this.socket = sock;
        this.rx = Buffer.alloc(0);
        resolve();
      });
      sock.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      sock.on('data', (chunk) => this.onData(typeof chunk === 'string' ? Buffer.from(chunk) : chunk));
      sock.on('close', () => this.onClose(sock));
      sock.on('error', () => {
        /* gestito da 'close' */
      });
    });
    await sleep(this.opts.connectDelayMs);
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  /**
   * Legge `quantity` holding register a partire da `address`. Restituisce i valori uint16 grezzi.
   * `unitId` serve solo per interrogare un altro dispositivo sulla stessa connessione (SDongle).
   */
  readHoldingRegisters(address: number, quantity: number, unitId = this.opts.unitId): Promise<number[]> {
    const run = () => this.doRead(address, quantity, unitId);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async doRead(address: number, quantity: number, unitId: number): Promise<number[]> {
    if (!this.connected) throw new ModbusError('non connesso');
    if (quantity < 1 || quantity > 125) throw new ModbusError(`quantità non valida: ${quantity}`);
    this.tid = (this.tid + 1) & 0xffff;
    const tid = this.tid;
    const req = Buffer.alloc(12);
    req.writeUInt16BE(tid, 0); // transaction id
    req.writeUInt16BE(0, 2); // protocol id
    req.writeUInt16BE(6, 4); // lunghezza: unit id + PDU
    req.writeUInt8(unitId, 6);
    req.writeUInt8(0x03, 7);
    req.writeUInt16BE(address, 8);
    req.writeUInt16BE(quantity, 10);

    const result = await new Promise<number[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        // Dopo un timeout lo stream può essere disallineato: si chiude e si riconnette.
        this.close();
        reject(new ModbusError(`timeout leggendo ${address} (${quantity} registri)`));
      }, this.opts.timeoutMs);
      this.pending = { tid, resolve, reject, timer };
      this.socket!.write(req);
    });
    if (this.opts.requestDelayMs > 0) await sleep(this.opts.requestDelayMs);
    if (result.length !== quantity) throw new ModbusError(`risposta di ${result.length} registri invece di ${quantity}`);
    return result;
  }

  private onData(chunk: Buffer): void {
    this.rx = Buffer.concat([this.rx, chunk]);
    while (this.rx.length >= 7) {
      const len = this.rx.readUInt16BE(4);
      const frameLen = 6 + len;
      if (this.rx.length < frameLen) return;
      const frame = this.rx.subarray(0, frameLen);
      this.rx = this.rx.subarray(frameLen);
      this.handleFrame(frame);
    }
  }

  private handleFrame(frame: Buffer): void {
    const p = this.pending;
    if (!p) return;
    const tid = frame.readUInt16BE(0);
    if (tid !== p.tid) return; // risposta tardiva a una richiesta scaduta
    clearTimeout(p.timer);
    this.pending = null;
    const fc = frame.readUInt8(7);
    if (fc & 0x80) {
      const code = frame.readUInt8(8);
      p.reject(new ModbusError(`eccezione Modbus ${code}: ${EXCEPTIONS[code] ?? 'sconosciuta'}`, code));
      return;
    }
    if (fc !== 0x03) {
      p.reject(new ModbusError(`funzione inattesa nella risposta: ${fc}`));
      return;
    }
    const byteCount = frame.readUInt8(8);
    const regs: number[] = [];
    for (let i = 0; i < byteCount / 2; i++) regs.push(frame.readUInt16BE(9 + i * 2));
    p.resolve(regs);
  }

  private onClose(sock: net.Socket): void {
    // 'close' arriva in ritardo: se nel frattempo ci si è riconnessi, non deve toccare la connessione nuova.
    if (this.socket !== null && this.socket !== sock) return;
    this.socket = null;
    const p = this.pending;
    if (p) {
      clearTimeout(p.timer);
      this.pending = null;
      p.reject(new ModbusError('connessione chiusa'));
    }
  }
}

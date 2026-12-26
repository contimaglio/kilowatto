import dgram from 'node:dgram';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { parseFileConfig, type AlertsConfig, type InternetDeviceConfig } from '../src/config.js';
import { buildQuery, dnsProbe, isReplyTo } from '../src/drivers/internet/dns-probe.js';
import { InternetDriver } from '../src/drivers/internet/driver.js';
import { isOnline } from '../src/drivers/types.js';
import { memoryStore } from './helpers.js';

const YAML = `
devices:
  - { code: internet, driver: internet-dns, name: Internet }
`;
const parsed = parseFileConfig(YAML, {});
const cfg = parsed.devices[0] as InternetDeviceConfig;
const alerts: AlertsConfig = parsed.alerts;

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

function fakeDns(reply: (query: Buffer) => Buffer | null): Promise<number> {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.on('message', (msg, from) => {
      const r = reply(msg);
      if (r) s.send(r, from.port, from.address);
    });
    s.bind(0, '127.0.0.1', () => resolve((s.address() as AddressInfo).port));
    cleanup.push(() => s.close());
  });
}

const asReply = (q: Buffer) => {
  const r = Buffer.from(q);
  r[2] = r[2]! | 0x80;
  return r;
};

describe('sonda DNS', () => {
  it('costruisce una richiesta A valida e piccola', () => {
    const q = buildQuery(0x1234, 'dns.google');
    expect(q.toString('hex')).toBe('12340100000100000000000003646e7306676f6f676c650000010001');
    expect(isReplyTo(0x1234, q)).toBe(false); // è una richiesta, non una risposta
    expect(isReplyTo(0x1234, asReply(q))).toBe(true);
    expect(isReplyTo(0x9999, asReply(q))).toBe(false);
  });

  it('misura il tempo di risposta', async () => {
    const port = await fakeDns(asReply);
    const ms = await dnsProbe('127.0.0.1', 'dns.google', 1000, port);
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1000);
  });

  it('nessuna risposta, o una risposta a un\'altra richiesta: persa', async () => {
    const silent = await fakeDns(() => null);
    const wrong = await fakeDns((q) => {
      const r = asReply(q);
      r.writeUInt16BE(q.readUInt16BE(0) ^ 1, 0);
      return r;
    });
    const res = await Promise.all([silent, wrong].map((p) => dnsProbe('127.0.0.1', 'dns.google', 100, p)));
    expect(res).toEqual([null, null]);
  });
});

describe('InternetDriver', () => {
  const t0 = Date.parse('2026-07-15T10:00:00Z');
  function setup(answers: Array<number | null>) {
    const asked: string[] = [];
    const probe = async (server: string) => {
      asked.push(server);
      return answers.shift() ?? null;
    };
    const store = memoryStore([new InternetDriver(cfg, memoryStore([]), alerts).registration()]);
    const status: number[] = [];
    store.on('sample', (e) => {
      if (e.key === 'internet.line_status') status.push(e.v);
    });
    const driver = new InternetDriver(cfg, store, alerts, probe);
    return { store, driver, asked, status, v: (c: string) => store.getLive(`internet.${c}`)?.v };
  }

  it('default: ogni 30 s, due server', () => {
    expect(cfg).toMatchObject({ interval_sec: 30, servers: ['1.1.1.1', '8.8.8.8'] });
  });

  it('alterna i server; il jitter confronta lo stesso server', async () => {
    const s = setup([10, 30, 14]);
    await s.driver.poll(t0);
    await s.driver.poll(t0 + 30_000);
    expect(s.v('jitter')).toBeUndefined();
    await s.driver.poll(t0 + 60_000);
    expect(s.asked).toEqual(['1.1.1.1', '8.8.8.8', '1.1.1.1']);
    expect(s.v('latency')).toBe(14);
    expect(s.v('jitter')).toBe(4);
    expect(s.v('loss')).toBe(0);
  });

  it('una richiesta persa e confermata dall\'altro server non è un\'interruzione', async () => {
    const s = setup([10, null, 12]);
    await s.driver.poll(t0);
    await s.driver.poll(t0 + 30_000);
    expect(s.v('loss')).toBe(100);
    expect(s.v('latency')).toBe(10); // la verifica non sostituisce la misura
    expect(s.status).toEqual([1]);
  });

  it('linea assente: una sola transizione, nessuna verifica ripetuta, driver sempre online', async () => {
    const s = setup([10, null, null, null, null, 11]);
    await s.driver.poll(t0);
    await s.driver.poll(t0 + 30_000); // persa + 2 verifiche
    expect(s.asked).toHaveLength(4);
    await s.driver.poll(t0 + 60_000); // già assente: una sola richiesta
    expect(s.asked).toHaveLength(5);
    expect(s.v('line_status')).toBe(0);
    expect(isOnline(s.driver.status())).toBe(true); // niente alert "offline"
    await s.driver.poll(t0 + 90_000);
    expect(s.status).toEqual([1, 0, 1]);
    expect(s.v('jitter')).toBeUndefined();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { parseFileConfig } from '../src/config.js';
import { ShellyRelayDriver } from '../src/drivers/shelly/relay.js';
import { memoryStore } from './helpers.js';

const file = parseFileConfig(`
devices:
  - code: outdoor_light
    driver: shelly-gen1-relay
    name: Luce esterna
    host: shelly
`);
const cfg = file.devices[0]!;
if (cfg.driver !== 'shelly-gen1-relay') throw new Error('config di test');

function setup(fetcher: (url: string, timeoutMs: number) => Promise<unknown>) {
  const reg = new ShellyRelayDriver(cfg as never, null as never, file.alerts).registration();
  const store = memoryStore([reg]);
  return { store, driver: new ShellyRelayDriver(cfg as never, store, file.alerts, fetcher) };
}
// Risposta reale di GET /status (29/12/2026), abbreviata.
const status = (ison: boolean, power = 16.9) => ({ relays: [{ ison, source: 'input' }], meters: [{ power, is_valid: true, total: 33 }] });

describe('ShellyRelayDriver', () => {
  it('legge stato e potenza; un evento solo quando lo stato cambia', async () => {
    const { store, driver } = setup(async () => status(true));
    await driver.poll(1000);
    expect(store.getLive('outdoor_light.output')).toMatchObject({ v: 1, label: 'Accesa' });
    expect(store.getLive('outdoor_light.power')?.v).toBe(16.9);
    const pending = store.pendingCount();
    await driver.poll(2000);
    expect(store.pendingCount()).toBe(pending + 1); // solo la potenza
    expect(driver.status().lastError).toBeNull();
  });

  it('comanda il relè e registra lo stato confermato', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ison: false });
    const { store, driver } = setup(fetcher);
    expect(await driver.turn(false)).toBe(false);
    expect(fetcher).toHaveBeenCalledWith('http://shelly/relay/0?turn=off', cfg.timeout_ms);
    expect(store.getLive('outdoor_light.output')).toMatchObject({ v: 0, label: 'Spenta' });
  });

  it('scarta una lettura iniziata prima del comando', async () => {
    let answer!: (v: unknown) => void;
    const { store, driver } = setup((url) =>
      url.endsWith('/status') ? new Promise((r) => (answer = r)) : Promise.resolve({ ison: true }),
    );
    const poll = driver.poll(Date.now());
    await driver.turn(true);
    answer(status(false, 0));
    await poll;
    expect(store.getLive('outdoor_light.output')?.v).toBe(1);
  });

  it('errori: la lettura li riporta nello stato, il comando li rilancia', async () => {
    const { store, driver } = setup(async () => ({}));
    await driver.poll(1000);
    expect(driver.status()).toMatchObject({ lastSuccess: null, lastError: expect.stringMatching(/relè/) });
    await expect(driver.turn(true)).rejects.toThrow(/relè/);
    expect(store.getLive('outdoor_light.output')).toBeUndefined();
  });
});

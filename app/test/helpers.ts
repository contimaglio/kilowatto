import { Registry } from '../src/db/registry.js';
import { metricKey } from '../src/metrics.js';
import type { DeviceRegistration } from '../src/db/registry.js';
import { Store } from '../src/store.js';

/** Registry in memoria con id progressivi, per i test senza DB. */
export function memoryRegistry(devices: DeviceRegistration[]): Registry {
  const reg = new Registry();
  let id = 1;
  for (const d of devices) {
    for (const m of d.metrics) reg.add(metricKey(d.code, m.code), { id: id++, deviceCode: d.code, def: m });
  }
  return reg;
}

export function memoryStore(devices: DeviceRegistration[]): Store {
  return new Store(memoryRegistry(devices), { maxBufferAgeMs: 3600_000, clockCheck: () => true });
}

import { describe, expect, it, vi } from 'vitest';
import { QueryService } from '../src/queries.js';
import { Store } from '../src/store.js';
import { memoryRegistry } from './helpers.js';

const state = (code: string) => ({ code, name: code, kind: 'state' as const, agg: 'none' as const });

describe('eventi non ancora scritti sul DB', () => {
  function setup(rows: unknown[] = []) {
    const registry = memoryRegistry([{ code: 'tv', driver: 'x', name: 'TV', metrics: [state('on'), state('app')] }]);
    const store = new Store(registry, { maxBufferAgeMs: 3600_000, clockCheck: () => true });
    const pool = { query: vi.fn().mockResolvedValue({ rows }) };
    return { store, pool, queries: new QueryService(pool as never, registry, store, 'Europe/Rome', null, false) };
  }

  it('si uniscono a quelli del DB, senza doppioni, i più recenti per primi', async () => {
    const { store, queries } = setup([{ t: new Date(1000), metric_id: 2, value: 5, label: 'netflix' }]);
    store.record('tv.app', 1000, 5, { label: 'netflix' });
    store.record('tv.app', 2000, 6, { label: 'youtube' });
    store.record('tv.on', 1500, 1, { label: 'Accesa' });
    store.record('tv.app', 9000, 7, { label: 'fuori periodo' });
    expect((await queries.events(0, 5000, 'tv.app')).map((e) => [e.t, e.label])).toEqual([[2000, 'youtube'], [1000, 'netflix']]);
    expect((await queries.events(0, 5000)).map((e) => e.key)).toEqual(['tv.app', 'tv.on', 'tv.app']);
  });

  it('restano visibili durante la scrittura', async () => {
    const { store } = setup();
    store.record('tv.app', 1000, 5, { label: 'netflix' });
    let done!: () => void;
    const flush = store.flush({ query: () => new Promise((r) => (done = () => r({ rows: [] }))) } as never);
    expect(store.pendingEvents(2, 0, 5000)).toHaveLength(1);
    done();
    await flush;
    expect(store.pendingEvents(2, 0, 5000)).toHaveLength(0);
  });
});

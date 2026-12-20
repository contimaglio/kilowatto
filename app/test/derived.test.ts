import { describe, expect, it } from 'vitest';
import { computeFlows, housePower, stringDeviation, stringPowers } from '../src/compute/derived.js';
import { DerivedService } from '../src/compute/derived-service.js';
import { memoryStore } from './helpers.js';

describe('housePower', () => {
  it('P_AC − P_rete, senza sommare la batteria', () => {
    expect(housePower(0, -1562)).toBe(1562); // notte, prelievo dalla rete (dati del test)
    expect(housePower(2800, 1000)).toBe(1800);
    expect(housePower(100, 150)).toBe(0); // letture non simultanee → mai negativo
  });
});

describe('computeFlows', () => {
  it('giorno: FV copre casa, batteria e immissione', () => {
    const f = computeFlows(3000, 500, 1000, 1400);
    expect(f.pvToBattery).toBe(500);
    expect(f.pvToGrid).toBe(1000);
    expect(f.pvToHouse).toBe(1400);
    expect(f.gridToHouse).toBe(0);
    expect(f.batteryToHouse).toBe(0);
  });

  it('notte: batteria e rete alimentano la casa', () => {
    const f = computeFlows(0, -800, -700, 1500);
    expect(f.batteryToHouse).toBe(800);
    expect(f.gridToHouse).toBe(700);
    expect(f.pvToHouse).toBe(0);
  });
});

describe('stringhe', () => {
  it('potenze e scostamento', () => {
    const { p1, p2 } = stringPowers(350, 4.5, 340, 4.2);
    expect(p1).toBeCloseTo(1575);
    expect(p2).toBeCloseTo(1428);
    expect(stringDeviation(p1, p2, 3000, 500)).toBeCloseTo(9.333, 2);
  });

  it('nessun confronto sotto la soglia di produzione', () => {
    expect(stringDeviation(100, 50, 400, 500)).toBeNull();
    expect(stringDeviation(0, 0, 600, 500)).toBeNull();
  });
});

describe('DerivedService', () => {
  function setup(submeters: string[]) {
    const store = memoryStore([
      { code: 'inverter', driver: 'x', name: 'x', metrics: [{ code: 'house_power', name: 'h', kind: 'gauge', agg: 'avg' }] },
      {
        code: 'em',
        driver: 'x',
        name: 'x',
        metrics: submeters.map((k) => ({ code: k.split('.')[1]!, name: k, kind: 'gauge' as const, agg: 'avg' as const })),
      },
      { code: 'derived', driver: 'derived', name: 'd', metrics: [{ code: 'other_power', name: 'o', kind: 'gauge', agg: 'avg', min: 0 }] },
    ]);
    const svc = new DerivedService(store, 'inverter.house_power', submeters);
    store.on('sample', (svc as unknown as { onSample: (e: unknown) => void }).onSample);
    return { store, svc };
  }
  const t = Date.parse('2026-12-18T12:01:00Z');

  it('altro consumo = media casa nel minuto − sottocontatori', () => {
    const { store, svc } = setup(['em.washer_power', 'em.heatpump_power']);
    for (let i = 0; i < 6; i++) store.record('inverter.house_power', t - 50_000 + i * 10_000, 2000 + i * 100); // media 2250
    store.record('em.washer_power', t, 500);
    store.record('em.heatpump_power', t, 1000);
    expect(svc.compute(t)).toBe(750);
    expect(store.getLive('derived.other_power')?.v).toBe(750);
  });

  // Forno che alterna 1 kW e 5 W a ogni lettura da 10 s, sopra 300 W di altri carichi non misurati.
  // Con "media casa − ultima lettura" usciva 797,5 W (ultima lettura 5 W) oppure 0 (ultima 1000 W).
  it.each([
    ['ultima lettura del forno a 5 W', 0],
    ['ultima lettura del forno a 1000 W', 1],
  ])('carico a cicli: il forno non finisce in "altro" (%s)', (_name, phase) => {
    const { store, svc } = setup(['em.oven_power']);
    // Letture fuori dalla finestra (t − 60 s è escluso): non devono contare.
    store.record('inverter.house_power', t - 60_000, 9000);
    store.record('em.oven_power', t - 60_000, 0);
    for (let i = 0; i < 6; i++) {
      const ts = t - 50_000 + i * 10_000;
      const oven = (i + phase) % 2 === 0 ? 1000 : 5;
      store.record('em.oven_power', ts, oven);
      store.record('inverter.house_power', ts, 300 + oven);
    }
    expect(svc.compute(t)).toBeCloseTo(300);
    expect(store.getLive('derived.other_power')?.v).toBe(300);
  });

  it('sottocontatore senza letture nel minuto: ultima lettura se recente, altrimenti niente calcolo', () => {
    const { store, svc } = setup(['em.boiler_power']);
    for (let i = 0; i < 6; i++) store.record('inverter.house_power', t - 50_000 + i * 10_000, 1500);
    store.record('em.boiler_power', t - 90_000, 1200);
    expect(svc.compute(t)).toBe(300);

    const late = t + 60_000; // ultima lettura del boiler vecchia di 150 s
    for (let i = 0; i < 6; i++) store.record('inverter.house_power', late - 50_000 + i * 10_000, 1500);
    expect(svc.compute(late)).toBeNull();
    expect(store.getLive('derived.other_power')?.t).toBe(t);
  });
});

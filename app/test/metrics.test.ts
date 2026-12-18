import { describe, expect, it } from 'vitest';
import { validateValue, type MetricDef } from '../src/metrics.js';

const gauge: MetricDef = { code: 'p', name: 'p', kind: 'gauge', agg: 'avg', min: 0, max: 100 };
const counter: MetricDef = { code: 'c', name: 'c', kind: 'counter', agg: 'delta', min: 0, maxRatePerHour: 10 };
const daily: MetricDef = { ...counter, resetsDaily: true };
const T0 = Date.parse('2026-12-18T12:00:00Z');

describe('validateValue', () => {
  it('range fisico', () => {
    expect(validateValue(gauge, 50).ok).toBe(true);
    expect(validateValue(gauge, -1).ok).toBe(false);
    expect(validateValue(gauge, 101).ok).toBe(false);
    expect(validateValue(gauge, Number.NaN).ok).toBe(false);
  });

  it('contatore monotono', () => {
    expect(validateValue(counter, 100.1, { v: 100, t: T0 }, T0 + 60_000).ok).toBe(true);
    expect(validateValue(counter, 99, { v: 100, t: T0 }, T0 + 60_000).ok).toBe(false);
  });

  it('salto massimo proporzionale al tempo trascorso', () => {
    // 10 kWh/h, 5 minuti → max 10 * 5/60 * 1.5 = 1.25
    expect(validateValue(counter, 101.2, { v: 100, t: T0 }, T0 + 5 * 60_000).ok).toBe(true);
    expect(validateValue(counter, 102, { v: 100, t: T0 }, T0 + 5 * 60_000).ok).toBe(false);
    // dopo 3 ore offline un salto di 20 è plausibile
    expect(validateValue(counter, 120, { v: 100, t: T0 }, T0 + 3 * 3600_000).ok).toBe(true);
  });

  it('ripartenza da un valore piccolo (reset del dispositivo)', () => {
    expect(validateValue(counter, 0.05, { v: 100, t: T0 }, T0 + 60_000).ok).toBe(true);
  });

  it('contatore giornaliero: azzeramento a mezzanotte ammesso', () => {
    expect(validateValue(daily, 0, { v: 25.3, t: T0 }, T0 + 60_000).ok).toBe(true);
  });
});

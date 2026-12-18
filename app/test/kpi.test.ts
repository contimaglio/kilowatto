import { describe, expect, it } from 'vitest';
import { batteryCycles, computeKpi, counterDeltas, sumDeltas } from '../src/compute/kpi.js';
import { autoStep, circularMean, periodRange } from '../src/queries.js';

const day = { yield: 20, exported: 8, imported: 3, charged: 5, discharged: 4, pvIntegral: 21 };

describe('computeKpi', () => {
  it('variante A (formule originali)', () => {
    const k = computeKpi(day, false);
    expect(k.production).toBe(20);
    expect(k.consumption).toBe(14); // 20 − 8 + 3 − (5 − 4)
    expect(k.selfConsumptionPct).toBeCloseTo(60); // (20 − 8) / 20
    expect(k.selfSufficiencyPct).toBeCloseTo(78.571, 2); // (14 − 3) / 14
  });

  it('variante B (32106 include la scarica della batteria)', () => {
    const k = computeKpi(day, true);
    expect(k.consumption).toBe(15); // 20 − 8 + 3
    expect(k.production).toBe(21); // ∫ P_DC
    expect(k.selfConsumptionPct).toBeCloseTo(61.905, 2);
    expect(k.selfSufficiencyPct).toBeCloseTo(80);
  });

  it('dati mancanti → null, percentuali senza divisioni per zero', () => {
    const k = computeKpi({ ...day, imported: null }, false);
    expect(k.consumption).toBeNull();
    expect(k.selfSufficiencyPct).toBeNull();
    const night = computeKpi({ yield: 0, exported: 0, imported: 2, charged: 0, discharged: 1, pvIntegral: 0 }, false);
    expect(night.selfConsumptionPct).toBeNull();
    expect(night.consumption).toBe(3);
  });
});

describe('sumDeltas / batteryCycles', () => {
  it('somma periodi ignorando i null', () => {
    const s = sumDeltas([day, { ...day, yield: null }]);
    expect(s.yield).toBe(20);
    expect(s.exported).toBe(16);
    expect(batteryCycles(s.discharged, 10)).toBeCloseTo(0.8);
    expect(batteryCycles(5, undefined)).toBeNull();
  });
});

describe('counterDeltas', () => {
  const H = 3600_000;
  it('usa last − last precedente per non perdere l\'energia a cavallo dei bucket', () => {
    const rows = [
      { bucket: 0, first: 100, last: 104 },
      { bucket: H, first: 104.2, last: 110 },
      { bucket: 2 * H, first: 110.1, last: 111 },
    ];
    expect(counterDeltas(rows, 1.1 * H).map((d) => +d.delta.toFixed(3))).toEqual([4, 6, 1]);
  });

  it('dopo un buco o un reset usa last − first', () => {
    const rows = [
      { bucket: 0, first: 100, last: 104 },
      { bucket: 5 * H, first: 120, last: 121 }, // buco di 5 ore
      { bucket: 6 * H, first: 0, last: 2 }, // reset del contatore
    ];
    expect(counterDeltas(rows, 1.1 * H).map((d) => d.delta)).toEqual([4, 1, 2]);
  });
});

describe('periodRange', () => {
  it('giorno, mese e anno in ora locale', () => {
    const d = periodRange('day', '2026-12-18', 'Europe/Rome');
    expect(new Date(d.from).toISOString()).toBe('2026-12-17T23:00:00.000Z');
    expect(new Date(d.to).toISOString()).toBe('2026-12-18T23:00:00.000Z');
    const m = periodRange('month', '2026-03-10', 'Europe/Rome');
    expect(new Date(m.from).toISOString()).toBe('2026-02-28T23:00:00.000Z');
    expect(new Date(m.to).toISOString()).toBe('2026-03-31T22:00:00.000Z'); // dopo il cambio d'ora
    const y = periodRange('year', '2026-06-01', 'Europe/Rome');
    expect(new Date(y.to).toISOString()).toBe('2026-12-31T23:00:00.000Z');
  });

  it('giorno del cambio d\'ora da 25 ore', () => {
    const d = periodRange('day', '2026-10-25', 'Europe/Rome');
    expect((d.to - d.from) / 3600_000).toBe(25);
  });

  it('rifiuta date non valide', () => {
    expect(() => periodRange('day', '18/12/2026', 'Europe/Rome')).toThrow(/data non valida/);
  });
});

describe('autoStep / circularMean', () => {
  it('sceglie l\'aggregazione in base all\'ampiezza', () => {
    const H = 3600_000;
    expect(autoStep(0, 6 * H)).toBe('raw');
    expect(autoStep(0, 3 * 24 * H)).toBe('5m');
    expect(autoStep(0, 30 * 24 * H)).toBe('1h');
    expect(autoStep(0, 365 * 24 * H)).toBe('1d');
  });

  it('media circolare: 350° e 10° → 0°', () => {
    const r = (d: number) => (d * Math.PI) / 180;
    const sin = (Math.sin(r(350)) + Math.sin(r(10))) / 2;
    const cos = (Math.cos(r(350)) + Math.cos(r(10))) / 2;
    expect(Math.round(circularMean(sin, cos)) % 360).toBe(0);
  });
});

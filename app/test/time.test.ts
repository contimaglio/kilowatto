import { describe, expect, it } from 'vitest';
import { clockLooksValid, localDateString, parseItalianDateTime, zonedToUtc } from '../src/time.js';

describe('parseItalianDateTime', () => {
  it('converte l\'ora solare (CET, +1)', () => {
    const r = parseItalianDateTime('18/12/2026 18:00:00');
    expect(r?.date.toISOString()).toBe('2026-12-18T17:00:00.000Z');
    expect(r?.ambiguous).toBe(false);
  });

  it('converte l\'ora legale (CEST, +2)', () => {
    const r = parseItalianDateTime('15/07/2026 12:15:00');
    expect(r?.date.toISOString()).toBe('2026-07-15T10:15:00.000Z');
  });

  it('segnala l\'ora ambigua di ottobre e prende la prima occorrenza (CEST)', () => {
    // 25/10/2026: alle 03:00 CEST si torna alle 02:00 CET → 02:30 esiste due volte
    const r = parseItalianDateTime('25/10/2026 02:30:00');
    expect(r?.ambiguous).toBe(true);
    expect(r?.date.toISOString()).toBe('2026-10-25T00:30:00.000Z');
  });

  it('segnala l\'ora inesistente di marzo', () => {
    // 29/03/2026: alle 02:00 CET si salta alle 03:00 CEST
    const r = parseItalianDateTime('29/03/2026 02:30:00');
    expect(r?.nonexistent).toBe(true);
  });

  it('rifiuta formati non validi', () => {
    expect(parseItalianDateTime('2026-12-18 18:00')).toBeNull();
    expect(parseItalianDateTime('32/13/2026 18:00:00')).toBeNull();
  });
});

describe('zonedToUtc / localDateString', () => {
  it('mezzanotte locale', () => {
    const r = zonedToUtc({ year: 2026, month: 12, day: 19, hour: 0, minute: 0, second: 0 }, 'Europe/Rome');
    expect(r.date.toISOString()).toBe('2026-12-18T23:00:00.000Z');
    expect(localDateString(r.date)).toBe('2026-12-19');
  });
});

describe('clockLooksValid', () => {
  it('rifiuta un orologio precedente alla build', () => {
    expect(clockLooksValid(Date.parse('1970-01-01T00:00:10Z'), '2026-12-01T00:00:00Z')).toBe(false);
    expect(clockLooksValid(Date.parse('2026-12-18T00:00:00Z'), '2026-12-01T00:00:00Z')).toBe(true);
    expect(clockLooksValid(0, undefined)).toBe(true);
  });
});

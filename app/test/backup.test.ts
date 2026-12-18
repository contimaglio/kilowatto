import { describe, expect, it } from 'vitest';
import { selectToDelete } from '../src/backup/backup.js';

const RE = /^kilowatto-(\d{4}-\d{2}-\d{2})\.dump$/;

function names(from: string, days: number): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => `kilowatto-${new Date(start + i * 86_400_000).toISOString().slice(0, 10)}.dump`);
}

describe('selectToDelete', () => {
  it('tiene 7 giornalieri + le domeniche delle ultime 4 settimane', () => {
    // 60 giorni fino al 18/12/2026 (venerdì)
    const all = [...names('2026-10-20', 60), 'altro-file.txt'];
    const del = selectToDelete(all, '2026-12-18', 7, 4, RE);
    const kept = all.filter((n) => !del.includes(n));
    expect(kept).toContain('altro-file.txt'); // file estranei non toccati
    const keptDates = kept.filter((n) => RE.test(n)).map((n) => RE.exec(n)![1]);
    // ultimi 7 giorni
    for (const d of ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']) {
      expect(keptDates).toContain(d);
    }
    // domeniche entro 28 giorni: 06/12, 29/11, 22/11 (13/12 già nei giornalieri)
    expect(keptDates).toEqual(expect.arrayContaining(['2026-12-06', '2026-11-29', '2026-11-22']));
    expect(keptDates).not.toContain('2026-11-15'); // domenica oltre 4 settimane
    expect(keptDates).not.toContain('2026-12-11');
    expect(keptDates).toHaveLength(10);
  });
});

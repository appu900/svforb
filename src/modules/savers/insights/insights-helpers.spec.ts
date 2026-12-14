import { BadRequestException } from '@nestjs/common';
import { csvCell, csvExport, csvFilename, parseCsv } from './csv';
import { divRound, kg3, pct, ratio1 } from './insights.definitions';
import { localDateIn, resolvePeriod } from './insights-scope';
import { siteState } from './site-state';

describe('S12 insights helpers', () => {
  it('csvExport: BOM, filter comment, quoting, formula guard; parseCsv reads it back', () => {
    const rows = [
      { name: 'Bag, "large"', minor: 1200, note: '=HYPERLINK("x")' },
      { name: 'Line\nbreak', minor: -50, note: null },
    ];
    const csv = csvExport(rows, [
      { header: 'name', value: (r) => r.name },
      { header: 'minor', value: (r) => r.minor },
      { header: 'note', value: (r) => r.note },
    ], { from: '2026-11-01', to: '2026-11-30', siteId: 'all', state: undefined });
    expect(csv.startsWith('﻿# Saveful Savers export · from=2026-11-01 · to=2026-11-30 · siteId=all\r\nname,minor,note\r\n')).toBe(true);
    expect(csv).toContain('"Bag, ""large"""');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(parseCsv(csv)).toEqual([
      { name: 'Bag, "large"', minor: '1200', note: `'=HYPERLINK("x")` },
      { name: 'Line\nbreak', minor: '-50', note: '' },
    ]);
    expect(csvCell(-50)).toBe('-50');
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell(Number.NaN)).toBe('');
    expect(csvFilename('payments', '2026-11-01', '2026-11-30')).toBe('saveful-savers-payments-2026-11-01-2026-11-30.csv');
    expect(csvFilename('../x', '2026/11', 'a b')).toBe('saveful-savers-x-202611-ab.csv');
  });

  it('percentages and averages round half up and never divide by zero', () => {
    expect(pct(80, 100)).toBe(80);
    expect(pct(14, 15)).toBe(93);
    expect(pct(1, 8)).toBe(13);
    expect(pct(5, 0)).toBe(0);
    expect(ratio1(72, 60)).toBe(1.2);
    expect(ratio1(1, 0)).toBe(0);
    expect(divRound(48000, 60)).toBe(800);
    expect(divRound(5, 2)).toBe(3);
    expect(kg3(0.1 + 0.2)).toBe(0.3);
  });

  it('siteState: Australian postcodes only, ACT before NSW', () => {
    expect(siteState('AU', '3141')).toBe('VIC');
    expect(siteState('AU', '2000')).toBe('NSW');
    expect(siteState('AU', '2600')).toBe('ACT');
    expect(siteState('AU', '0800')).toBe('NT');
    expect(siteState('AU', '7000')).toBe('TAS');
    expect(siteState('AU', 'abcd')).toBeNull();
    expect(siteState('NZ', '1010')).toBeNull();
    expect(siteState('AU', null)).toBeNull();
  });

  it('resolvePeriod: defaults to this month in the timezone, prior period of equal length, validation', () => {
    const now = new Date('2026-11-30T14:00:00Z'); // 1 Dec 01:00 in Melbourne, still 30 Nov in UTC
    expect(localDateIn(now, 'Australia/Melbourne')).toBe('2026-12-01');
    expect(resolvePeriod({}, now, 'Australia/Melbourne').period).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(resolvePeriod({}, now, 'UTC').period).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(resolvePeriod({ from: '2026-11-01', to: '2026-11-30' }, now, 'UTC').priorPeriod).toEqual({ from: '2026-10-02', to: '2026-10-31' });
    expect(() => resolvePeriod({ from: '2026-11-02', to: '2026-11-01' }, now, 'UTC')).toThrow(BadRequestException);
    expect(() => resolvePeriod({ from: '2026-02-30', to: '2026-03-01' }, now, 'UTC')).toThrow(BadRequestException);
    expect(() => resolvePeriod({ from: '2025-11-29', to: '2026-11-30' }, now, 'UTC')).toThrow(BadRequestException);
    expect(resolvePeriod({ from: '2025-11-30', to: '2026-11-30' }, now, 'UTC').period.from).toBe('2025-11-30');
  });
});

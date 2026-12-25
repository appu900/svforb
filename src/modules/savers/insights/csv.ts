/**
 * The one CSV writer for every Savers export (S12 task 2; PB1 export routes, S13 statements): `text/csv`, UTF-8 with a
 * BOM (Excel opens it as UTF-8), a header comment naming the filters, then a header row and one row per record.
 * Numbers are written exactly as the JSON has them (minor units stay integers), so CSV totals equal JSON totals.
 * Cells that a spreadsheet would run as a formula are prefixed with `'` (CSV injection, OWASP).
 */
export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';
export const UTF8_BOM = '﻿';

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | boolean | null | undefined;
}

export type CsvFilters = Record<string, string | number | boolean | null | undefined>;

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let s = value;
  if (FORMULA_START.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** `# Saveful Savers export · from=2026-11-01 · to=2026-11-30 · siteId=all` (only filters that are set). */
export function csvFilterComment(filters: CsvFilters, product = 'Saveful Savers'): string {
  const parts = Object.entries(filters)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${String(v).replace(/[\r\n]/g, ' ')}`);
  return `# ${product} export${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
}

export function csvExport<T>(rows: readonly T[], columns: readonly CsvColumn<T>[], filters: CsvFilters, product?: string): string {
  const lines = [csvFilterComment(filters, product), columns.map((c) => csvCell(c.header)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(c.value(row))).join(','));
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

/** `saveful-savers-<section>-<from>-<to>.csv` (PB1 Content-Disposition). Section and dates are sanitised. */
export function csvFilename(section: string, from: string, to: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9-]/g, '');
  return `saveful-savers-${safe(section)}-${safe(from)}-${safe(to)}.csv`;
}

/**
 * Reads a CSV written by csvExport back into header-keyed records (tests, and "CSV totals equal JSON totals").
 * Skips the BOM and `#` comment lines. Handles quoted cells with commas, quotes and line breaks.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const body = text.startsWith(UTF8_BOM) ? text.slice(1) : text;
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atLineStart = true;
  let comment = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (comment) {
      if (ch === '\n') {
        comment = false;
        atLineStart = true;
      }
      continue;
    }
    if (atLineStart && ch === '#' && !quoted) {
      comment = true;
      continue;
    }
    atLineStart = false;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      records.push(row);
      row = [];
      cell = '';
      atLineStart = true;
    } else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    records.push(row);
  }
  const [header, ...data] = records;
  if (!header) return [];
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

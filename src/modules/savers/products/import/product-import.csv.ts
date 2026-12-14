import { FoodType, ProductKind, ProductScope, StorageKind } from '@prisma/client';

/** CONTRACT B.2: the import columns, exactly (any order). */
export const IMPORT_COLUMNS = [
  'kind',
  'name',
  'description',
  'category',
  'foodType',
  'referencePrice',
  'saverPrice',
  'netWeightKg',
  'storage',
  'allergens',
  'dietary',
  'sku',
  'gtin',
  'scope',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2_000;

export interface CsvRecord {
  /** Line of the file the record starts on (the header is line 1), as a spreadsheet shows it */
  row: number;
  cells: string[];
}

/** RFC 4180 reader: quoted cells may hold commas, quotes ("") and line breaks. Fully empty lines are skipped. */
export function readCsv(text: string): CsvRecord[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const end = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0].trim() !== '') out.push({ row: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n') {
      end();
      line++;
      start = line;
    } else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || cells.length) end();
  return out;
}

export interface ImportRowError {
  row: number;
  field: string | null;
  code: string;
}

/** Header check: every CONTRACT column once, nothing else (case-insensitive; `allergens(;)` style suffixes allowed). */
export function headerIndex(header: string[]): Map<ImportColumn, number> | string {
  const index = new Map<ImportColumn, number>();
  for (let i = 0; i < header.length; i++) {
    const name = header[i].trim().replace(/\(.*\)$/, '');
    const col = IMPORT_COLUMNS.find((c) => c.toLowerCase() === name.toLowerCase());
    if (!col) return `Unknown column "${header[i].trim()}"`;
    if (index.has(col)) return `Column "${col}" appears twice`;
    index.set(col, i);
  }
  const missing = IMPORT_COLUMNS.filter((c) => !index.has(c));
  if (missing.length) return `Missing columns: ${missing.join(', ')}`;
  return index;
}

const MONEY = /^\d{1,7}(\.\d{1,2})?$/;

/** "12.5" → 1250 (2-decimal currencies; every Savers market today). Empty → null; bad → undefined. */
export function moneyMinor(v: string): number | null | undefined {
  const s = v.trim().replace(/^\$/, '');
  if (s === '') return null;
  if (!MONEY.test(s)) return undefined;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

function list(v: string): string[] {
  return v
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x !== '');
}

function upper(v: string): string {
  return v.trim().toUpperCase().replace(/[\s-]+/g, '_');
}

/**
 * One CSV row → the POST /savers/products body (validated afterwards by the same DTO and ProductsService rules as the
 * app). Format errors the DTO cannot see (prices that are not money, a number that is not a number) are returned
 * as errors here.
 */
export function rowToProduct(
  cells: string[],
  index: Map<ImportColumn, number>,
  siteId: number | null,
): { body: Record<string, unknown>; errors: { field: string; code: string }[] } {
  const get = (c: ImportColumn) => (cells[index.get(c)!] ?? '').trim();
  const errors: { field: string; code: string }[] = [];
  const body: Record<string, unknown> = {};

  const kind = upper(get('kind'));
  body.kind = kind === 'BAG' || kind === 'SAVER_BAG' ? ProductKind.BAG : kind === 'ITEM' || kind === 'SAVER_ITEM' ? ProductKind.ITEM : kind;
  body.name = get('name');
  body.description = get('description');
  body.categoryKey = upper(get('category'));
  body.foodType = upper(get('foodType')) as FoodType;
  body.storage = upper(get('storage')) as StorageKind;
  const scope = upper(get('scope'));
  body.scope = scope === '' ? (siteId !== null ? ProductScope.SITE : ProductScope.ORG) : scope;
  if (body.scope === ProductScope.SITE && siteId !== null) body.siteId = siteId;

  for (const [col, key] of [
    ['referencePrice', 'referencePriceMinor'],
    ['saverPrice', 'saverPriceMinor'],
  ] as const) {
    const m = moneyMinor(get(col));
    if (m === undefined) errors.push({ field: col, code: 'INVALID' });
    else if (m !== null) body[key] = m;
  }
  const weight = get('netWeightKg');
  if (weight !== '') {
    const w = Number(weight);
    if (!/^\d+(\.\d+)?$/.test(weight) || !Number.isFinite(w)) errors.push({ field: 'netWeightKg', code: 'INVALID' });
    else body.netWeightKg = w;
  }
  const allergens = list(get('allergens'));
  if (allergens.length) body.allergens = allergens.map(upper);
  const dietary = list(get('dietary'));
  if (dietary.length) body.dietary = dietary.map(upper);
  if (get('sku') !== '') body.sku = get('sku');
  if (get('gtin') !== '') body.gtin = get('gtin');
  return { body, errors };
}

/** DTO property → CSV column, for row errors. */
export const FIELD_TO_COLUMN: Record<string, string> = {
  kind: 'kind',
  name: 'name',
  description: 'description',
  categoryKey: 'category',
  foodType: 'foodType',
  storage: 'storage',
  scope: 'scope',
  siteId: 'scope',
  referencePriceMinor: 'referencePrice',
  saverPriceMinor: 'saverPrice',
  netWeightKg: 'netWeightKg',
  allergens: 'allergens',
  dietary: 'dietary',
  sku: 'sku',
  gtin: 'gtin',
};

import { FoodDateType, Prisma, Product, StorageKind } from '@prisma/client';

/** The Product shape of CONTRACT §A. `sku: null` for buyers while the seller is hidden. */
export interface ProductView {
  id: string;
  name: string;
  sku: string | null;
  imageUrl: string | null;
  categoryKey: string;
  storage: StorageKind;
  storageNotes: string | null;
  allergens: string[];
  netWeightKg: number | null;
}

export const num = (d: Prisma.Decimal | null): number | null => (d === null ? null : Number(d.toString()));
export const dateOnly = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

export function productView(p: Product): ProductView {
  return {
    id: p.publicId,
    name: p.name,
    sku: p.sku,
    imageUrl: p.imageUrl,
    categoryKey: p.categoryKey,
    storage: p.storage,
    storageNotes: p.storageNotes,
    allergens: p.allergens,
    netWeightKg: num(p.netWeightKg),
  };
}

const short = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "14 Jan" of a `@db.Date` value. */
export const dayMonth = (d: Date): string => short.format(d);

/** "BB 14 Jan" / "Use by 14 Jan" (M11). Null when there is no date. */
export function foodDateLabel(type: FoodDateType, date: Date | null, withYear = false): string | null {
  if (!date || type === FoodDateType.NOT_APPLICABLE) return null;
  return `${type === FoodDateType.USE_BY ? 'Use by' : 'BB'} ${dayMonth(date)}${withYear ? ` ${date.getUTCFullYear()}` : ''}`;
}

/** "$7,600" or "$10.50" in the market's currency. */
export function money(minor: number, currency: string): string {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

export function publicIdParam(id: string): string {
  return id.slice(0, 64);
}

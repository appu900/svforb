import { FoodDateType, ProductKind, SaversListingStatus } from '@prisma/client';
import { instantForLocalTime, parseLocalTime } from '../../connections/connection.schedule';
import { localMinutesOf } from '../../consolidated/services/consolidated-preferred';
import { MarketDateRules } from '../../marketplace-core/markets/market.types';
import {
  discountTooLow,
  invalidPrice,
  invalidQuantity,
  invalidWindow,
  windowAfterUseBy,
} from '../savers.errors';

/**
 * Pure listing rules (SPEC §5.3, §5.5, §5.6). No I/O: the service passes in the site timezone, market settings and
 * "now". Every rule here has a table-driven spec in listing.rules.spec.ts.
 */

export const MAX_LISTING_QUANTITY = 999;
export const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;

export type ListingTab = 'DRAFT' | 'ACTIVE' | 'SCHEDULED' | 'PAUSED' | 'SOLD_OUT' | 'ENDED';
export type DerivedStatus = SaversListingStatus | 'PARTIALLY_SOLD';

/** Statuses after which a listing never changes status again. */
export const FINAL_STATUSES: readonly SaversListingStatus[] = [
  SaversListingStatus.ENDED,
  SaversListingStatus.WITHDRAWN,
  SaversListingStatus.REMOVED,
];

/** B09 tabs (SPEC §5.6). DRAFT is an addition so unpublished drafts can be found again. */
export const TAB_STATUSES: Record<ListingTab, readonly SaversListingStatus[]> = {
  DRAFT: [SaversListingStatus.DRAFT],
  ACTIVE: [SaversListingStatus.LIVE],
  SCHEDULED: [SaversListingStatus.SCHEDULED],
  PAUSED: [SaversListingStatus.PAUSED],
  SOLD_OUT: [SaversListingStatus.SOLD_OUT],
  ENDED: FINAL_STATUSES,
};

export function tabOf(status: SaversListingStatus): ListingTab {
  const tab = (Object.keys(TAB_STATUSES) as ListingTab[]).find((t) => TAB_STATUSES[t].includes(status));
  return tab ?? 'ENDED';
}

export function isFinal(status: SaversListingStatus): boolean {
  return FINAL_STATUSES.includes(status);
}

export interface ListingQuantities {
  quantityTotal: number;
  quantitySold: number;
  quantityReserved: number;
  quantityWithdrawn: number;
}

/** R-INV-02: remaining = total − sold − reserved − withdrawn (never below 0). */
export function remaining(q: ListingQuantities): number {
  return Math.max(0, q.quantityTotal - q.quantitySold - q.quantityReserved - q.quantityWithdrawn);
}

/** PARTIALLY_SOLD is derived, never stored: a LIVE listing with some sold and some left. */
export function derivedStatus(l: ListingQuantities & { status: SaversListingStatus }): DerivedStatus {
  if (l.status === SaversListingStatus.LIVE && l.quantitySold > 0 && remaining(l) > 0) return 'PARTIALLY_SOLD';
  return l.status;
}

/** SPEC §5.3: saving and its percentage, rounded to a whole percent. */
export function saving(referencePriceMinor: number, saverPriceMinor: number): { savingMinor: number; savingPct: number } {
  const savingMinor = referencePriceMinor - saverPriceMinor;
  const savingPct = referencePriceMinor > 0 ? Math.round((savingMinor * 100) / referencePriceMinor) : 0;
  return { savingMinor, savingPct };
}

export interface PriceInput {
  kind: ProductKind;
  referencePriceMinor: number;
  saverPriceMinor: number;
}

export interface DiscountSettings {
  minBagDiscountBps: number | null;
  minItemDiscountBps: number | null;
}

/** R-LST-01 and R-LST-06. */
export function validatePrices(p: PriceInput, settings: DiscountSettings): void {
  if (!Number.isInteger(p.saverPriceMinor) || !Number.isInteger(p.referencePriceMinor)) {
    throw invalidPrice('Prices must be whole cents.');
  }
  if (p.saverPriceMinor <= 0) throw invalidPrice('The Saver price must be more than zero.');
  if (p.saverPriceMinor >= p.referencePriceMinor) {
    throw invalidPrice('The Saver price must be lower than the normal price or minimum value.', {
      referencePriceMinor: p.referencePriceMinor,
      saverPriceMinor: p.saverPriceMinor,
    });
  }
  const minBps = p.kind === ProductKind.BAG ? settings.minBagDiscountBps : settings.minItemDiscountBps;
  // saving / reference ≥ minBps / 10000, compared without division
  if (minBps !== null && (p.referencePriceMinor - p.saverPriceMinor) * 10_000 < minBps * p.referencePriceMinor) {
    throw discountTooLow({ minDiscountBps: minBps });
  }
}

/** R-LST-02; `committed` = sold + reserved + withdrawn for an existing listing (R-LST-30 is checked separately). */
export function validateQuantity(quantityTotal: number): void {
  if (!Number.isInteger(quantityTotal) || quantityTotal < 1 || quantityTotal > MAX_LISTING_QUANTITY) {
    throw invalidQuantity(`Quantity must be a whole number from 1 to ${MAX_LISTING_QUANTITY}.`, { quantityTotal });
  }
}

export interface ListingTimes {
  availableFrom: Date;
  collectionStart: Date;
  collectionEnd: Date;
}

/** R-LST-03 (the parts that do not depend on "now"). */
export function validateWindow(t: ListingTimes): void {
  if (t.collectionEnd.getTime() <= t.collectionStart.getTime()) {
    throw invalidWindow('The collection window must end after it starts.');
  }
  if (t.collectionStart.getTime() < t.availableFrom.getTime()) {
    throw invalidWindow('Collection cannot start before the listing becomes available.');
  }
  if (t.collectionEnd.getTime() - t.collectionStart.getTime() > MAX_WINDOW_MS) {
    throw invalidWindow('The collection window can be at most 24 hours.');
  }
}

/** At publish and resume: the window must still be ahead (R-LST-03, R-LST-31). */
export function validateNotOver(t: Pick<ListingTimes, 'collectionEnd'>, now: Date): void {
  if (t.collectionEnd.getTime() <= now.getTime()) {
    throw invalidWindow('The collection window has already ended.');
  }
}

export interface FoodDateInput {
  foodDateType: FoodDateType;
  /** YYYY-MM-DD (site-local calendar date) */
  foodDate: string | null;
  /** Site-local "HH:mm"; null = the market's no-time rule */
  foodDateTime: string | null;
}

/**
 * The instant the use-by passes: the date at `foodDateTime`, or at the market's no-time rule (AU "23:59"),
 * in the site's timezone. Daylight-saving safe (instantForLocalTime resolves the offset twice).
 */
export function useByInstant(foodDate: string, foodDateTime: string | null, timezone: string, rules: MarketDateRules): Date {
  const [y, m, d] = foodDate.split('-').map(Number);
  const localDate = new Date(Date.UTC(y, m - 1, d));
  return instantForLocalTime(timezone, localDate, parseLocalTime(foodDateTime ?? rules.noTimeUseByMeans));
}

/** Food date fields fit together; R-LST-04 for use-by. Best-before past the window is allowed and disclosed (R-LST-05, AU). */
export function validateFoodDate(f: FoodDateInput, t: Pick<ListingTimes, 'collectionEnd'>, timezone: string, rules: MarketDateRules): void {
  if (f.foodDateType === FoodDateType.NOT_APPLICABLE) {
    if (f.foodDate !== null || f.foodDateTime !== null) {
      throw invalidWindow('Leave the food date empty when it does not apply.');
    }
    return;
  }
  if (f.foodDate === null) throw invalidWindow('Enter the use-by or best-before date.');
  if (f.foodDateTime !== null && f.foodDateType !== FoodDateType.USE_BY) {
    throw invalidWindow('A time can only be given for a use-by date.');
  }
  if (f.foodDateType === FoodDateType.USE_BY) {
    const useBy = useByInstant(f.foodDate, f.foodDateTime, timezone, rules);
    if (t.collectionEnd.getTime() > useBy.getTime()) throw windowAfterUseBy({ useBy: useBy.toISOString() });
  }
}

export interface CollectionHours {
  collectionDays: string[];
  collectionStartTime: string | null;
  collectionEndTime: string | null;
}

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

/**
 * R-LST-03: a window outside the site's usual collection hours only warns. Returns `['OUTSIDE_COLLECTION_HOURS']`
 * when the window starts on a day the site does not collect, or starts/ends outside its hours. No hours set → none.
 */
export function collectionHoursWarnings(t: Pick<ListingTimes, 'collectionStart' | 'collectionEnd'>, hours: CollectionHours, timezone: string): string[] {
  if (!hours.collectionDays.length || !hours.collectionStartTime || !hours.collectionEndTime) return [];
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' })
    .format(t.collectionStart)
    .toUpperCase();
  const day = WEEKDAYS.find((w) => weekday.startsWith(w));
  const open = parseLocalTime(hours.collectionStartTime);
  const close = parseLocalTime(hours.collectionEndTime);
  const start = localMinutesOf(t.collectionStart, timezone);
  const sameDay = t.collectionEnd.getTime() - t.collectionStart.getTime() < 24 * 60 * 60 * 1000;
  const end = localMinutesOf(t.collectionEnd, timezone);
  const inside =
    day !== undefined &&
    hours.collectionDays.map((d) => d.toUpperCase()).includes(day) &&
    start >= open &&
    sameDay &&
    end <= close &&
    end > start;
  return inside ? [] : ['OUTSIDE_COLLECTION_HOURS'];
}

/** Publishing: LIVE now, or SCHEDULED until availableFrom (SPEC §5.6). */
export function statusAtPublish(availableFrom: Date, now: Date): SaversListingStatus {
  return availableFrom.getTime() > now.getTime() ? SaversListingStatus.SCHEDULED : SaversListingStatus.LIVE;
}

/** Resume (R-LST-31): back to SCHEDULED, SOLD_OUT or LIVE depending on time and stock. */
export function statusAtResume(l: ListingQuantities & { availableFrom: Date }, now: Date): SaversListingStatus {
  if (l.availableFrom.getTime() > now.getTime()) return SaversListingStatus.SCHEDULED;
  return remaining(l) === 0 ? SaversListingStatus.SOLD_OUT : SaversListingStatus.LIVE;
}

/** "YYYY-MM-DD" of a @db.Date value. */
export function dateOnly(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

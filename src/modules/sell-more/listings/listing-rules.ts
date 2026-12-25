import { FoodDateType, SellMoreBuyerAction, SellMoreComparisonType, SellMoreDeliveryMethod, SellMoreFormatKey, SellMoreFormatStatus, SellMoreFreightPayer, SellMoreListingStatus, SellMorePauseReason } from '@prisma/client';
import { FeeRule } from '../../marketplace-core/fees/compute-fee';
import { Packaging, count, quantity, unitsPer } from '../common/packaging';
import { money } from '../common/views';
import { SellMoreErrorKey } from '../sell-more.errors';
import { commissionOn } from '../settings/fee-terms';

/** Every listing rule (SPEC §5) as a pure function. Services lock, load, ask here, and write. */

export const DAY_MS = 86_400_000;
export const MAX_AVAILABLE_DAYS = 180;
/** Totals are stored in 32-bit columns. */
const MAX_TOTAL = 2_000_000_000;
/** Order of the M05 cards. */
export const FORMAT_ORDER: SellMoreFormatKey[] = [SellMoreFormatKey.CARTON, SellMoreFormatKey.PALLET, SellMoreFormatKey.WHOLE_LOT, SellMoreFormatKey.UNIT];
/** What a marketplace card shows as "the" price. */
const CARD_ORDER: SellMoreFormatKey[] = [SellMoreFormatKey.CARTON, SellMoreFormatKey.PALLET, SellMoreFormatKey.UNIT, SellMoreFormatKey.WHOLE_LOT];

export interface FormatTerms {
  format: SellMoreFormatKey;
  enabled: boolean;
  priceMinor: number;
  minQuantity: number;
  multipleOf: number | null;
  status: SellMoreFormatStatus;
  pricedUnits: number | null;
}

export interface StockNumbers {
  totalUnits: number;
  heldUnits: number;
  soldUnits: number;
  withdrawnUnits: number;
  /** Part of `heldUnits`: open requests and offers, not agreed yet */
  openHeldUnits: number;
}

export interface ListingTerms extends StockNumbers, Packaging {
  minimumOrderMinor: number;
  formats: FormatTerms[];
}

export type FormatView = {
  format: SellMoreFormatKey;
  enabled: boolean;
  priceMinor: number | null;
  minQuantity: number | null;
  multipleOf: number | null;
  unitsPer: number;
  availableQuantity: number;
  status: 'ACTIVE' | 'PRICE_NEEDED' | 'UNAVAILABLE';
};

// ─── Stock ───────────────────────────────────────────────────────────────────

export const available = (l: Omit<StockNumbers, 'openHeldUnits'>): number => l.totalUnits - l.heldUnits - l.soldUnits - l.withdrawnUnits;

/** Everything no one has agreed to buy yet. A whole-lot price is for exactly this many units (R-SM-LST-05). */
export const unsold = (l: StockNumbers): number => available(l) + l.openHeldUnits;

/** Withdrawn after a part sale; comes back only when the units it was set for are all unsold again. */
export function wholeLotStatus(l: StockNumbers, pricedUnits: number | null): SellMoreFormatStatus {
  const left = unsold(l);
  return left > 0 && left !== pricedUnits ? SellMoreFormatStatus.PRICE_NEEDED : SellMoreFormatStatus.ACTIVE;
}

/** Status from stock and time. A paused listing stays paused; the caller handles that. */
export function openStatus(l: Omit<StockNumbers, 'openHeldUnits'> & { startsAt: Date | null; endsAt: Date | null }, now: Date): SellMoreListingStatus {
  if (l.endsAt && now >= l.endsAt) return SellMoreListingStatus.ENDED;
  if (l.startsAt && now < l.startsAt) return SellMoreListingStatus.SCHEDULED;
  return available(l) > 0 ? SellMoreListingStatus.LIVE : SellMoreListingStatus.SOLD_OUT;
}

// ─── Formats and minimums (R-SM-LST-04/06) ───────────────────────────────────

function size(l: ListingTerms, format: SellMoreFormatKey): number | null {
  return format === SellMoreFormatKey.WHOLE_LOT ? unsold(l) : unitsPer(format, l);
}

const roundUp = (n: number, to: number | null) => (to && to > 1 ? Math.ceil(n / to) * to : n);

/** The smallest quantity a buyer may order: minimum, "multiples of" and the minimum order value together. */
export function smallestQuantity(l: Pick<ListingTerms, 'minimumOrderMinor'>, f: Pick<FormatTerms, 'format' | 'priceMinor' | 'minQuantity' | 'multipleOf'>): number {
  if (f.format === SellMoreFormatKey.WHOLE_LOT) return 1;
  return roundUp(Math.max(f.minQuantity, f.priceMinor > 0 ? Math.ceil(l.minimumOrderMinor / f.priceMinor) : 1), f.multipleOf);
}

/** How many can be ordered now, in this format. */
export function largestQuantity(l: ListingTerms, f: Pick<FormatTerms, 'format' | 'multipleOf'>): number {
  if (f.format === SellMoreFormatKey.WHOLE_LOT) return l.openHeldUnits === 0 && available(l) > 0 ? 1 : 0;
  const per = size(l, f.format);
  if (!per) return 0;
  const n = Math.floor(available(l) / per);
  return f.multipleOf && f.multipleOf > 1 ? Math.floor(n / f.multipleOf) * f.multipleOf : n;
}

export function formatViews(l: ListingTerms): FormatView[] {
  return FORMAT_ORDER.flatMap((format): FormatView[] => {
    const per = size(l, format);
    if (!per && format !== SellMoreFormatKey.WHOLE_LOT) return [];
    const f = l.formats.find((x) => x.format === format);
    if (!f) return [{ format, enabled: false, priceMinor: null, minQuantity: null, multipleOf: null, unitsPer: per ?? 0, availableQuantity: 0, status: 'UNAVAILABLE' }];
    const most = largestQuantity(l, f);
    const status = !f.enabled ? 'UNAVAILABLE' : f.status === SellMoreFormatStatus.PRICE_NEEDED ? 'PRICE_NEEDED' : most >= smallestQuantity(l, f) ? 'ACTIVE' : 'UNAVAILABLE';
    return [{ format, enabled: f.enabled, priceMinor: f.priceMinor, minQuantity: f.minQuantity, multipleOf: f.multipleOf, unitsPer: per ?? 0, availableQuantity: status === 'ACTIVE' ? most : 0, status }];
  });
}

export interface Problem {
  key: SellMoreErrorKey;
  text: string;
  details?: Record<string, unknown>;
}

const WORD: Record<SellMoreFormatKey, string> = { UNIT: 'product', CARTON: 'carton', PALLET: 'pallet', WHOLE_LOT: 'whole lot' };

/** Can this quantity be ordered? The price is the asking price or an offer. `units` and `goodsMinor` are always filled when known. */
export function checkQuantity(l: ListingTerms, format: SellMoreFormatKey, amount: number, currency: string, offerPriceMinor?: number) {
  const problems: Problem[] = [];
  const f = l.formats.find((x) => x.format === format && x.enabled);
  const view = formatViews(l).find((v) => v.format === format);
  if (!f || !view || f.status === SellMoreFormatStatus.PRICE_NEEDED) {
    return { units: 0, goodsMinor: 0, askingMinor: 0, meetsMinimum: false, problems: [{ key: 'NOT_AVAILABLE' as const, text: `This stock isn’t sold by the ${WORD[format]} right now.` }] };
  }
  const whole = format === SellMoreFormatKey.WHOLE_LOT;
  const n = whole ? 1 : amount;
  if (!Number.isSafeInteger(n) || n < 1 || n * view.unitsPer > MAX_TOTAL || n * Math.max(f.priceMinor, offerPriceMinor ?? 0) > MAX_TOTAL) {
    return { units: 0, goodsMinor: 0, askingMinor: 0, meetsMinimum: false, problems: [{ key: 'INVALID_QUANTITY' as const, text: `Enter how many ${WORD[format]}s you want.` }] };
  }
  const units = whole ? available(l) : n * view.unitsPer;
  const goodsMinor = n * (offerPriceMinor ?? f.priceMinor);
  const askingMinor = n * f.priceMinor;
  if (whole ? l.openHeldUnits > 0 || units < 1 : units > available(l)) {
    const left = quantity(available(l), l);
    problems.push({
      key: 'INSUFFICIENT_STOCK',
      text: whole && available(l) > 0 ? 'Part of this stock is in someone else’s open offer, so the whole lot can’t be bought right now.' : available(l) > 0 ? `Only ${left.label} left.` : 'Nothing is left right now.',
      details: { available: left },
    });
  }
  if (!whole && n < f.minQuantity) problems.push({ key: 'BELOW_MINIMUM', text: `The minimum is ${count(f.minQuantity, WORD[format])}.`, details: { minQuantity: f.minQuantity } });
  if (!whole && f.multipleOf && n % f.multipleOf !== 0) problems.push({ key: 'INVALID_QUANTITY', text: `Order in multiples of ${f.multipleOf} ${WORD[format]}s.`, details: { multipleOf: f.multipleOf } });
  if (goodsMinor < l.minimumOrderMinor) {
    problems.push({ key: 'BELOW_MINIMUM', text: `The minimum order is ${money(l.minimumOrderMinor, currency)}.`, details: { minimumOrderMinor: l.minimumOrderMinor } });
  }
  return { units, goodsMinor, askingMinor, meetsMinimum: !problems.some((p) => p.key === 'BELOW_MINIMUM' || p.key === 'INVALID_QUANTITY'), problems };
}

/** "Meets the minimum of 10 cartons and $250" (M12). */
export function meetsText(l: ListingTerms, format: SellMoreFormatKey, currency: string): string {
  const f = l.formats.find((x) => x.format === format);
  const min = money(l.minimumOrderMinor, currency);
  return format === SellMoreFormatKey.WHOLE_LOT || !f || f.minQuantity <= 1 ? `Meets the ${min} minimum order` : `Meets the minimum of ${count(f.minQuantity, WORD[format])} and ${min}`;
}

// ─── Saving, commission, card price ──────────────────────────────────────────

export interface ComparisonTerms {
  comparisonType: SellMoreComparisonType | null;
  comparisonFormat: SellMoreFormatKey | null;
  comparisonPriceMinor: number | null;
  genuineConfirmed: boolean;
  savingHiddenAt: Date | null;
}

export interface SavingView {
  shown: boolean;
  percent: number | null;
  comparisonType: SellMoreComparisonType | null;
  reason: 'OVER_LIMIT' | 'HIDDEN_BY_SAVEFUL' | null;
}

/** R-SM-LST-07. The percent is null for buyers when it isn't shown; the seller still sees it with the reason. */
export function saving(c: ComparisonTerms, formats: readonly FormatTerms[], limitPercent: number): SavingView | null {
  if (!c.comparisonType || !c.comparisonFormat || !c.comparisonPriceMinor || !c.genuineConfirmed) return null;
  const f = formats.find((x) => x.format === c.comparisonFormat && x.enabled && x.status === SellMoreFormatStatus.ACTIVE);
  if (!f || f.priceMinor >= c.comparisonPriceMinor) return null;
  const percent = Math.floor(((c.comparisonPriceMinor - f.priceMinor) * 100) / c.comparisonPriceMinor);
  if (percent < 1) return null;
  // The exact share decides, so 70.4% is over a 70% limit even though it reads as 70%.
  const over = (c.comparisonPriceMinor - f.priceMinor) * 100 > limitPercent * c.comparisonPriceMinor;
  const reason = c.savingHiddenAt ? 'HIDDEN_BY_SAVEFUL' : over ? 'OVER_LIMIT' : null;
  return { shown: reason === null, percent, comparisonType: c.comparisonType, reason };
}

export const COMPARISON_TEXT: Record<SellMoreComparisonType, string> = { NORMAL_WHOLESALE: 'normal wholesale price', LAST_INVOICE: 'last invoice price', LIST_PRICE: 'list price' };
export const COMPARISON_SHORT: Record<SellMoreComparisonType, string> = { NORMAL_WHOLESALE: 'wholesale', LAST_INVOICE: 'last invoice', LIST_PRICE: 'list price' };

/** What the same goods cost at the comparison price; kept on the order when a saving was shown (R-SM-RPT-05). */
export function comparisonGoods(c: ComparisonTerms, l: ListingTerms, units: number): number | null {
  const per = c.comparisonFormat ? size(l, c.comparisonFormat) : null;
  const total = per && c.comparisonPriceMinor ? Math.round((c.comparisonPriceMinor * units) / per) : null;
  return total !== null && total <= MAX_TOTAL ? total : null;
}

/** "You keep about" (R-SM-LST-17): after commission on the smallest order in that format. */
export function youKeep(l: ListingTerms, rule: FeeRule): { format: SellMoreFormatKey; amountMinor: number }[] {
  return FORMAT_ORDER.flatMap((format) => {
    const f = l.formats.find((x) => x.format === format && x.enabled && x.priceMinor > 0);
    if (!f) return [];
    const n = smallestQuantity(l, f);
    return [{ format, amountMinor: f.priceMinor - Math.round(commissionOn(rule, n * f.priceMinor) / n) }];
  });
}

export function cardFormat(l: ListingTerms, wanted?: readonly SellMoreFormatKey[]): FormatView | null {
  const views = formatViews(l).filter((v) => v.status === 'ACTIVE');
  const order = [...CARD_ORDER.filter((f) => wanted?.includes(f)), ...CARD_ORDER];
  for (const format of order) {
    const v = views.find((x) => x.format === format);
    if (v) return v;
  }
  return null;
}

/** "a carton of 12", "a 13 kg carton", "a pallet" (M11). */
export function priceLabel(format: SellMoreFormatKey, p: Packaging, netWeightKg: number | null): string {
  if (format === SellMoreFormatKey.WHOLE_LOT) return 'for the whole lot';
  if (format === SellMoreFormatKey.PALLET) return 'a pallet';
  if (format === SellMoreFormatKey.UNIT) return 'each';
  if (p.unitsPerCarton === 1) return netWeightKg ? `a ${netWeightKg} kg carton` : 'a carton';
  return `a carton of ${p.unitsPerCarton}`;
}

/** Cheapest price per kg on sale, for sorting. Null when the weight isn't known. */
export function pricePerKg(l: ListingTerms, netWeightKg: number | null): number | null {
  if (!netWeightKg || netWeightKg <= 0) return null;
  const prices = formatViews(l)
    .filter((v) => v.enabled && v.status !== 'PRICE_NEEDED' && v.priceMinor && v.unitsPer > 0)
    .map((v) => (v.priceMinor ?? 0) / (v.unitsPer * netWeightKg));
  return prices.length ? Math.round(Math.min(...prices)) : null;
}

// ─── Delivery and times ──────────────────────────────────────────────────────

const M = SellMoreDeliveryMethod;

/** "Collect or freight", "Collect only", "Seller delivers" (M11). */
export function deliveryLabel(methods: readonly SellMoreDeliveryMethod[]): string {
  const has = (m: SellMoreDeliveryMethod) => methods.includes(m);
  const only = methods.length === 1;
  if (only && has(M.BUYER_COLLECTS)) return 'Collect only';
  if (only && has(M.SELLER_DELIVERS)) return 'Seller delivers';
  if (only && has(M.THIRD_PARTY_FREIGHT)) return 'Freight only';
  const words = [has(M.BUYER_COLLECTS) ? 'collect' : null, has(M.THIRD_PARTY_FREIGHT) ? 'freight' : null, has(M.SELLER_DELIVERS) ? 'delivery' : null].filter((w): w is string => w !== null);
  const text = words.length > 2 ? `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}` : words.join(' or ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const PAYS: Record<SellMoreFreightPayer, string> = { BUYER: 'buyer pays', SELLER: 'seller pays', AGREE_PER_ORDER: 'agreed for each order' };

/** "Collect, or arrange freight (buyer pays)" (M12). */
export function freightText(methods: readonly SellMoreDeliveryMethod[], paidBy: SellMoreFreightPayer | null): string {
  const pays = paidBy ? ` (${PAYS[paidBy]})` : '';
  const parts = [
    ...(methods.includes(M.BUYER_COLLECTS) ? ['collect'] : []),
    ...(methods.includes(M.THIRD_PARTY_FREIGHT) ? [`arrange freight${pays}`] : []),
    ...(methods.includes(M.SELLER_DELIVERS) ? [`the seller delivers${methods.includes(M.THIRD_PARTY_FREIGHT) ? '' : pays}`] : []),
  ];
  const text = parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')}, or ${parts[parts.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const DAY_KEYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** [1,2,3,4,5] → "Mon–Fri"; [1,3] → "Mon, Wed". */
export function daysLabel(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const d of sorted) {
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1] === d - 1) run.push(d);
    else runs.push([d]);
  }
  return runs.map((r) => (r.length > 2 ? `${DAY_NAMES[r[0] - 1]}–${DAY_NAMES[r[r.length - 1] - 1]}` : r.map((d) => DAY_NAMES[d - 1]).join(', '))).join(', ');
}

/** "06:00" → "6 am", "14:30" → "2:30 pm". */
export function clock(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

export function pickupLabel(days: readonly number[], from: string | null, to: string | null): string | null {
  return days.length && from && to ? `${daysLabel(days)}, ${clock(from)} to ${clock(to)}` : null;
}

// ─── Dates (R-SM-LST-10) ─────────────────────────────────────────────────────

export function dateProblem(d: { availableFrom: Date | null; availableUntil: Date | null; foodDateType: FoodDateType; foodDate: Date | null }, today: Date): string | null {
  if (!d.availableFrom || !d.availableUntil) return 'Choose when the stock is available.';
  if (d.availableUntil < d.availableFrom) return 'The end date is before the start date.';
  if (d.availableUntil < today) return 'The end date has already passed.';
  if ((d.availableUntil.getTime() - Math.max(d.availableFrom.getTime(), today.getTime())) / DAY_MS > MAX_AVAILABLE_DAYS) return `A listing can run for up to ${MAX_AVAILABLE_DAYS} days.`;
  if (d.foodDateType !== FoodDateType.NOT_APPLICABLE && d.foodDate && d.foodDate <= d.availableUntil) {
    return `The ${d.foodDateType === FoodDateType.USE_BY ? 'use-by' : 'best-before'} date must be after the listing ends.`;
  }
  return null;
}

// ─── Publish checks for prices and delivery (R-SM-LST-13) ────────────────────

export function priceProblem(l: ListingTerms, buyersCan: readonly SellMoreBuyerAction[], platformMinimumMinor: number, currency: string): string | null {
  const on = l.formats.filter((f) => f.enabled);
  if (!on.length) return 'Choose at least one way to sell: carton, pallet, whole lot or single product.';
  if (!buyersCan.includes(SellMoreBuyerAction.BUY_NOW) && !buyersCan.includes(SellMoreBuyerAction.OFFER)) return 'Let buyers use Buy Now, make an offer, or both.';
  if (l.minimumOrderMinor < platformMinimumMinor) return `The minimum order value is ${money(platformMinimumMinor, currency)}.`;
  for (const f of on) {
    if (f.format !== SellMoreFormatKey.WHOLE_LOT && !unitsPer(f.format, l)) return `This stock has no ${WORD[f.format]} size, so it can’t be sold by the ${WORD[f.format]}.`;
    if (f.priceMinor < 1) return `Add a price for the ${WORD[f.format]}.`;
    if (f.format === SellMoreFormatKey.WHOLE_LOT) {
      if (f.priceMinor < l.minimumOrderMinor) return `The whole-lot price is below your ${money(l.minimumOrderMinor, currency)} minimum order.`;
      continue;
    }
    const most = largestQuantity({ ...l, heldUnits: 0, openHeldUnits: 0, soldUnits: 0, withdrawnUnits: 0 }, f);
    if (smallestQuantity(l, f) > most) return `No order by the ${WORD[f.format]} can reach your minimum. Lower the minimum or list more stock.`;
  }
  return null;
}

export function deliveryProblem(d: { deliveryMethods: readonly unknown[]; freightPaidBy: unknown; pickupDays: readonly number[]; pickupFrom: string | null; pickupTo: string | null }): string | null {
  if (!d.deliveryMethods.length) return 'Choose how the stock gets to the buyer.';
  if (!d.freightPaidBy) return 'Choose who pays for freight.';
  if (!d.pickupDays.length || !d.pickupFrom || !d.pickupTo) return 'Add your pickup or dispatch times.';
  return d.pickupFrom < d.pickupTo ? null : 'The pickup or dispatch times end before they start.';
}

// ─── Seller texts (M08) ──────────────────────────────────────────────────────

/** "14 of 20 pallets sold or reserved"; "20 pallets" while nothing has sold. */
export function progress(l: StockNumbers & Packaging): { percent: number; label: string } {
  const gone = l.soldUnits + l.heldUnits;
  const total = quantity(l.totalUnits, l);
  if (gone === 0) return { percent: 0, label: total.label };
  const step = [unitsPer(SellMoreFormatKey.PALLET, l), unitsPer(SellMoreFormatKey.CARTON, l), 1].find((s): s is number => s !== null && gone % s === 0 && l.totalUnits % s === 0) ?? 1;
  const word = step === unitsPer(SellMoreFormatKey.PALLET, l) ? 'pallet' : step === unitsPer(SellMoreFormatKey.CARTON, l) ? 'carton' : 'product';
  return { percent: Math.floor((gone * 100) / l.totalUnits), label: `${(gone / step).toLocaleString('en-AU')} of ${count(l.totalUnits / step, word)} ${l.heldUnits ? 'sold or reserved' : 'sold'}` };
}

/** `reserved`: an open offer or request holds stock. Nothing is left to buy, but it is not sold yet either. */
export function statusLabel(status: SellMoreListingStatus, pause: SellMorePauseReason | null, priceNeeded: boolean, reserved = false): string {
  if (status === SellMoreListingStatus.PAUSED) {
    if (pause === SellMorePauseReason.SUSPENDED) return 'Paused by Saveful';
    if (pause === SellMorePauseReason.FEES_OVERDUE) return 'Paused: fee overdue';
    return pause === SellMorePauseReason.MODULE_OFF ? 'Paused: Sell More is off' : 'Paused';
  }
  if (status === SellMoreListingStatus.LIVE && priceNeeded) return 'Price needed';
  if (status === SellMoreListingStatus.SOLD_OUT && reserved) return 'Reserved';
  return { DRAFT: 'Draft', SCHEDULED: 'Scheduled', LIVE: 'Live', SOLD_OUT: 'Sold out', ENDED: 'Ended', REMOVED: 'Removed' }[status];
}

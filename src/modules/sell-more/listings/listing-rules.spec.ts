import { FeeCalc, FoodDateType, SellMoreBuyerAction, SellMoreDeliveryMethod, SellMoreFormatKey, SellMoreFormatStatus, SellMoreListingStatus } from '@prisma/client';
import { FormatTerms, ListingTerms, available, cardFormat, checkQuantity, dateProblem, deliveryLabel, formatViews, freightText, meetsText, openStatus, pickupLabel, priceLabel, pricePerKg, priceProblem, progress, saving, smallestQuantity, statusLabel, wholeLotStatus, youKeep } from './listing-rules';

const F = SellMoreFormatKey;
const f = (format: SellMoreFormatKey, priceMinor: number, over: Partial<FormatTerms> = {}): FormatTerms => ({ format, enabled: true, priceMinor, minQuantity: 1, multipleOf: null, status: SellMoreFormatStatus.ACTIVE, pricedUnits: format === F.WHOLE_LOT ? 9600 : null, ...over });
/** M04–M07: 20 pallets of yoghurt. */
const listing = (over: Partial<ListingTerms> = {}): ListingTerms => ({
  totalUnits: 9600, heldUnits: 0, openHeldUnits: 0, soldUnits: 0, withdrawnUnits: 0, unitsPerCarton: 12, cartonsPerPallet: 40, minimumOrderMinor: 25000,
  formats: [f(F.CARTON, 1200, { minQuantity: 10, multipleOf: 5 }), f(F.PALLET, 44000), f(F.WHOLE_LOT, 800000)],
  ...over,
});
const COMPARE = { comparisonType: 'NORMAL_WHOLESALE' as const, comparisonFormat: F.CARTON, comparisonPriceMinor: 1800, genuineConfirmed: true, savingHiddenAt: null };
const FLAT = { calc: FeeCalc.FLAT_BPS, rateBps: 1000 };
const D = (s: string) => new Date(`${s}T00:00:00Z`);

describe('the client’s example', () => {
  it('33% off, keeps $10.80 a carton', () => {
    expect(saving(COMPARE, listing().formats, 70)).toEqual({ shown: true, percent: 33, comparisonType: 'NORMAL_WHOLESALE', reason: null });
    expect(youKeep(listing(), FLAT)).toEqual([{ format: 'CARTON', amountMinor: 1080 }, { format: 'PALLET', amountMinor: 39600 }, { format: 'WHOLE_LOT', amountMinor: 720000 }]);
  });
  it('40 cartons = $480 and meets the minimum', () => {
    expect(checkQuantity(listing(), F.CARTON, 40, 'AUD')).toEqual({ units: 480, goodsMinor: 48000, askingMinor: 48000, meetsMinimum: true, problems: [] });
    expect(meetsText(listing(), F.CARTON, 'AUD')).toBe('Meets the minimum of 10 cartons and $250');
    expect(meetsText(listing(), F.WHOLE_LOT, 'AUD')).toBe('Meets the $250 minimum order');
  });
  it('labels', () => {
    expect(priceLabel(F.CARTON, listing(), 1)).toBe('a carton of 12');
    expect(priceLabel(F.CARTON, { unitsPerCarton: 1, cartonsPerPallet: 48 }, 13)).toBe('a 13 kg carton');
    expect(pickupLabel([1, 2, 3, 4, 5], '06:00', '14:00')).toBe('Mon–Fri, 6 am to 2 pm');
    expect(pickupLabel([1, 3, 6], '08:30', '12:00')).toBe('Mon, Wed, Sat, 8:30 am to 12 pm');
    expect(progress(listing({ soldUnits: 480 * 4, heldUnits: 480 * 10 }))).toEqual({ percent: 70, label: '14 of 20 pallets sold or reserved' });
    expect(progress(listing({ soldUnits: 480 }))).toEqual({ percent: 5, label: '1 of 20 pallets sold' });
    expect(progress(listing()).label).toBe('20 pallets');
    expect(progress(listing({ soldUnits: 480 + 12 })).label).toBe('41 of 800 cartons sold');
  });
  it.each([
    [['BUYER_COLLECTS'], 'Collect only'],
    [['SELLER_DELIVERS'], 'Seller delivers'],
    [['BUYER_COLLECTS', 'THIRD_PARTY_FREIGHT'], 'Collect or freight'],
    [['BUYER_COLLECTS', 'THIRD_PARTY_FREIGHT', 'SELLER_DELIVERS'], 'Collect, freight or delivery'],
  ])('%j → %s', (m, label) => expect(deliveryLabel(m as SellMoreDeliveryMethod[])).toBe(label));
  it('freight', () => expect(freightText(['BUYER_COLLECTS', 'THIRD_PARTY_FREIGHT'], 'BUYER')).toBe('Collect, or arrange freight (buyer pays)'));
});

describe('whole lot (R-SM-LST-05)', () => {
  it('open holds pause it, a sale withdraws it, a cancelled sale brings it back', () => {
    const held = listing({ heldUnits: 480, openHeldUnits: 480 });
    expect(wholeLotStatus(held, 9600)).toBe('ACTIVE');
    expect(formatViews(held).find((v) => v.format === 'WHOLE_LOT')?.status).toBe('UNAVAILABLE');
    expect(wholeLotStatus(listing({ heldUnits: 480 }), 9600)).toBe('PRICE_NEEDED');
    expect(wholeLotStatus(listing(), 9600)).toBe('ACTIVE');
    expect(wholeLotStatus(listing({ soldUnits: 9600 }), 9600)).toBe('ACTIVE');
  });
  it('a new price is for what is left, also while part is still on its way', () => {
    const l = listing({ heldUnits: 6 * 480, formats: [f(F.WHOLE_LOT, 600000, { pricedUnits: 14 * 480 })] });
    expect(wholeLotStatus(l, 14 * 480)).toBe('ACTIVE');
    expect(checkQuantity(l, F.WHOLE_LOT, 1, 'AUD')).toMatchObject({ units: 14 * 480, goodsMinor: 600000, problems: [] });
  });
});

describe('status in words (R-SM-LST-01)', () => {
  it('says "Reserved", not "Sold out", while an open offer holds the last stock', () => {
    expect(statusLabel(SellMoreListingStatus.SOLD_OUT, null, false, true)).toBe('Reserved');
    expect(statusLabel(SellMoreListingStatus.SOLD_OUT, null, false, false)).toBe('Sold out');
    expect(statusLabel(SellMoreListingStatus.LIVE, null, false, true)).toBe('Live');
  });
});

describe('quantities (R-SM-LST-04/06, R-SM-BUY-08/09)', () => {
  it.each([
    [F.CARTON, 5, 'BELOW_MINIMUM'],
    [F.CARTON, 12, 'INVALID_QUANTITY'],
    [F.CARTON, 0, 'INVALID_QUANTITY'],
    [F.CARTON, 1.5, 'INVALID_QUANTITY'],
    [F.CARTON, 20, 'BELOW_MINIMUM'], // $240 is under $250
    [F.PALLET, 21, 'INSUFFICIENT_STOCK'],
    [F.UNIT, 100, 'NOT_AVAILABLE'],
  ])('%s × %d → %s', (format, n, key) => expect(checkQuantity(listing(), format, n, 'AUD').problems.map((p) => p.key)).toContain(key));
  it('a whole lot needs every unit free', () => expect(checkQuantity(listing({ heldUnits: 12, openHeldUnits: 12 }), F.WHOLE_LOT, 1, 'AUD').problems[0].key).toBe('INSUFFICIENT_STOCK'));
  it('the smallest order follows minimum, multiples and value', () => expect(smallestQuantity(listing(), listing().formats[0])).toBe(25));
  it('an offer uses its own price', () => expect(checkQuantity(listing(), F.CARTON, 30, 'AUD', 1050)).toMatchObject({ goodsMinor: 31500, askingMinor: 36000, meetsMinimum: true }));
  it('a format that can’t reach its minimum any more is unavailable', () => {
    // A part sale also withdraws the whole-lot price (wholeLotStatus), so nothing is left to buy.
    const formats = listing().formats.map((x) => (x.format === F.WHOLE_LOT ? { ...x, status: SellMoreFormatStatus.PRICE_NEEDED } : x));
    const l = listing({ soldUnits: 9600 - 60, formats });
    expect(formatViews(l)[0]).toMatchObject({ format: 'CARTON', status: 'UNAVAILABLE', availableQuantity: 0 });
    expect(available(l)).toBe(60);
    expect(cardFormat(l)).toBeNull();
  });
});

describe('saving limits (R-SM-LST-07)', () => {
  const at = (price: number, c = {}) => saving({ ...COMPARE, comparisonPriceMinor: 10000, ...c }, [f(F.CARTON, price)], 70);
  it('exactly 70% is shown, more is not', () => {
    expect(at(3000)).toMatchObject({ shown: true, percent: 70 });
    expect(at(2999)).toMatchObject({ shown: false, percent: 70, reason: 'OVER_LIMIT' });
    expect(at(500)).toMatchObject({ shown: false, percent: 95, reason: 'OVER_LIMIT' });
  });
  it('no tick, no saving; a higher price, no saving; hidden by Saveful', () => {
    expect(at(5000, { genuineConfirmed: false })).toBeNull();
    expect(at(10000)).toBeNull();
    expect(at(5000, { savingHiddenAt: new Date() })).toMatchObject({ shown: false, reason: 'HIDDEN_BY_SAVEFUL' });
  });
});

describe('publish checks', () => {
  const buy = [SellMoreBuyerAction.BUY_NOW];
  it('the example passes', () => expect(priceProblem(listing(), buy, 25000, 'AUD')).toBeNull());
  it.each([
    ['nothing on', { formats: [] }, buy],
    ['only questions', {}, [SellMoreBuyerAction.QUESTION]],
    ['minimum below Saveful’s', { minimumOrderMinor: 10000 }, buy],
    ['a minimum nobody can reach', { formats: [f(F.PALLET, 44000, { minQuantity: 21 })] }, buy],
    ['pallets without a size', { cartonsPerPallet: null, formats: [f(F.PALLET, 44000)] }, buy],
    ['whole lot under the minimum', { formats: [f(F.WHOLE_LOT, 20000)] }, buy],
  ])('refuses %s', (_l, over, can) => expect(priceProblem(listing(over), can, 25000, 'AUD')).toEqual(expect.any(String)));

  const dates = { availableFrom: D('2026-12-15'), availableUntil: D('2027-01-10'), foodDateType: FoodDateType.BEST_BEFORE, foodDate: D('2027-01-14') };
  it('dates', () => {
    const today = D('2026-12-13');
    expect(dateProblem(dates, today)).toBeNull();
    expect(dateProblem({ ...dates, foodDate: D('2027-01-10') }, today)).toContain('best-before');
    expect(dateProblem({ ...dates, availableUntil: D('2026-12-14') }, today)).toContain('before the start');
    expect(dateProblem({ ...dates, availableFrom: D('2026-12-01'), availableUntil: D('2026-12-12') }, today)).toContain('passed');
    expect(dateProblem({ ...dates, availableUntil: D('2027-07-01'), foodDate: D('2028-01-01') }, today)).toContain('180');
  });
});

it('status from stock and time', () => {
  const l = { totalUnits: 10, heldUnits: 0, soldUnits: 0, withdrawnUnits: 0, startsAt: new Date('2026-12-15'), endsAt: new Date('2027-01-11') };
  expect(openStatus(l, new Date('2026-12-14'))).toBe(SellMoreListingStatus.SCHEDULED);
  expect(openStatus(l, new Date('2026-12-15'))).toBe(SellMoreListingStatus.LIVE);
  expect(openStatus({ ...l, heldUnits: 10 }, new Date('2026-12-16'))).toBe(SellMoreListingStatus.SOLD_OUT);
  expect(openStatus(l, new Date('2027-01-11'))).toBe(SellMoreListingStatus.ENDED);
});

it('price per kg uses the cheapest format', () => {
  expect(pricePerKg(listing(), 1)).toBe(83); // $8,000 for 9,600 kg
  expect(pricePerKg(listing(), null)).toBeNull();
});

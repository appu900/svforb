import { Prisma, SellMoreBuyerAction, SellMoreDocument, SellMoreFormatKey, StorageKind } from '@prisma/client';
import { ListingRow, listingTerms } from '../common/locks';
import { quantity } from '../common/packaging';
import { ProductView, dateOnly, foodDateLabel, num } from '../common/views';
import { docView } from '../documents/documents.service';
import { FormatView, available, cardFormat, deliveryLabel, formatViews, freightText, pickupLabel, priceLabel, saving } from '../listings/listing-rules';
import { BusinessInfo, party } from './party.service';

/**
 * The only code that turns a listing into something a buyer sees (R-SM-MKT-04/05). Buyers never get: the seller's
 * organisation, the site name or address, the map position, SKU, batch number, or a document before their order is
 * confirmed. While the name is hidden they don't get the name either. Anything new shown to buyers is added here.
 */
export type BuyerListing = ListingRow & { lot: { documents?: Pick<SellMoreDocument, 'publicId' | 'kind'>[] } };

export interface BuyerContext {
  distanceKm: number | null;
  savingLimitPercent: number;
  /** Formats the buyer filters on: the card shows that price */
  formats?: readonly SellMoreFormatKey[];
}

const TRANSPORT: Record<StorageKind, string> = { CHILLED: 'Refrigerated transport needed', FROZEN: 'Frozen transport needed', AMBIENT: 'No refrigeration needed' };

/** Copies on a published listing; the live product and lot while it is a draft (M07 preview). */
export function shownDetails(l: ListingRow) {
  const draft = l.publishedAt === null;
  return {
    title: draft ? l.product.name : l.title,
    imageUrl: draft ? l.product.imageUrl : l.imageUrl,
    categoryKey: draft ? l.product.categoryKey : l.categoryKey,
    storage: draft ? l.product.storage : l.storage,
    storageNotes: draft ? l.product.storageNotes : l.storageNotes,
    allergens: draft ? l.product.allergens : l.allergens,
    netWeightKg: draft ? l.lot.netWeightKg : l.netWeightKg,
    foodDateType: draft ? l.lot.foodDateType : l.foodDateType,
    foodDate: draft ? l.lot.foodDate : l.foodDate,
    conditionNote: draft ? l.lot.conditionNote : l.conditionNote,
    unitsPerCarton: draft ? l.lot.unitsPerCarton : l.unitsPerCarton,
    cartonsPerPallet: draft ? l.lot.cartonsPerPallet : l.cartonsPerPallet,
  };
}

export function buyerSaving(l: ListingRow, limitPercent: number) {
  const s = saving(l, l.formats, limitPercent);
  // Buyers are only told about a saving that may be shown.
  return s?.shown ? s : { shown: false, percent: null, comparisonType: null, reason: null };
}

export function buyerCard(l: ListingRow, seller: BusinessInfo | undefined, x: BuyerContext) {
  const d = shownDetails(l);
  const terms = listingTerms(l);
  const f = cardFormat(terms, x.formats);
  return {
    id: l.publicId,
    title: d.title,
    imageUrl: d.imageUrl,
    seller: party(seller, l.site, { hidden: l.hideSellerName, description: l.hiddenDescription }),
    price: f ? { amountMinor: f.priceMinor ?? 0, label: priceLabel(f.format, d, num(d.netWeightKg as Prisma.Decimal | null)), format: f.format, currency: l.currency } : null,
    available: quantity(available(l), d),
    foodDateLabel: foodDateLabel(d.foodDateType, d.foodDate),
    conditionNote: d.conditionNote,
    storage: d.storage,
    savingPercent: buyerSaving(l, x.savingLimitPercent).percent,
    distanceKm: x.distanceKm,
    deliveryLabel: deliveryLabel(l.deliveryMethods),
    canOffer: l.buyersCan.includes(SellMoreBuyerAction.OFFER),
    canBuyNow: l.buyersCan.includes(SellMoreBuyerAction.BUY_NOW),
    currency: l.currency,
  };
}

/** A price that isn't for sale at this moment is no news for a buyer: only formats that can be bought or may come back. */
function buyerFormats(l: ListingRow): FormatView[] {
  return formatViews(listingTerms(l))
    .filter((f) => f.enabled && f.status !== 'PRICE_NEEDED')
    .map((f) => ({ ...f }));
}

export function buyerDetail(l: BuyerListing, seller: BusinessInfo | undefined, x: BuyerContext & { answerHours: number }) {
  const d = shownDetails(l);
  const s = buyerSaving(l, x.savingLimitPercent);
  const product: ProductView = {
    // The product id would link a hidden listing to one that shows its name.
    id: l.publicId,
    name: d.title,
    sku: null,
    imageUrl: d.imageUrl,
    categoryKey: d.categoryKey,
    storage: d.storage,
    storageNotes: d.storageNotes,
    allergens: d.allergens,
    netWeightKg: num(d.netWeightKg as Prisma.Decimal | null),
  };
  return {
    ...buyerCard(l, seller, x),
    foodDateLabel: foodDateLabel(d.foodDateType, d.foodDate, true),
    product,
    formats: buyerFormats(l),
    saving: s,
    // "33% below normal wholesale price" is one carton against one carton: the format it was compared in.
    savingFormat: s.shown ? l.comparisonFormat : null,
    minimumOrderMinor: l.minimumOrderMinor,
    resaleLimits: l.resaleLimits,
    pickup: { suburb: party(seller, l.site, { hidden: l.hideSellerName, description: null }).suburb, times: pickupLabel(l.pickupDays, l.pickupFrom, l.pickupTo) },
    deliveryMethods: l.deliveryMethods,
    freightPaidBy: l.freightPaidBy,
    freightText: freightText(l.deliveryMethods, l.freightPaidBy),
    storageText: TRANSPORT[d.storage],
    loadingNotes: l.loadingNotes,
    unitsPerCarton: d.unitsPerCarton,
    cartonsPerPallet: d.cartonsPerPallet,
    availableUntil: dateOnly(l.availableUntil),
    documents: (l.lot.documents ?? []).map((doc) => docView(doc, false)),
    sellerAnswersWithinHours: x.answerHours,
  };
}

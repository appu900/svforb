import { Prisma, SellMoreHoldStatus } from '@prisma/client';
import { StockService } from '../../savers/stock/stock.service';
import { ListingTerms } from '../listings/listing-rules';
import { sellMoreError } from '../sell-more.errors';
import { Tx } from './sell-more-tx';

/**
 * Row locks. Order everywhere (R-SM-INV-08): stock balance → lot → listing → offer / order. Several rows of a kind: by id.
 * Each returns the row as it is after the lock was taken.
 */
export async function lockLot(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT "id" FROM "stock_lots" WHERE "id" = ${id} FOR UPDATE`;
  const row = await tx.stockLot.findUnique({ where: { id }, include: { product: true, site: true } });
  if (!row) throw sellMoreError('NOT_FOUND');
  return row;
}

export const LISTING_INCLUDE = {
  formats: true,
  lot: true,
  product: true,
  site: true,
  // Open requests and offers: they hold stock but nothing is agreed yet.
  holds: { where: { status: SellMoreHoldStatus.ACTIVE, committed: false }, select: { units: true } },
} satisfies Prisma.SellMoreListingInclude;
export type ListingRow = Prisma.SellMoreListingGetPayload<{ include: typeof LISTING_INCLUDE }>;

/** A draft shows the lot as it is now; after publishing the copies on the listing count. */
export function listingTerms(l: ListingRow): ListingTerms {
  const packaging = l.publishedAt ? l : l.lot;
  return {
    totalUnits: l.totalUnits,
    heldUnits: l.heldUnits,
    soldUnits: l.soldUnits,
    withdrawnUnits: l.withdrawnUnits,
    openHeldUnits: l.holds.reduce((sum, h) => sum + h.units, 0),
    unitsPerCarton: packaging.unitsPerCarton,
    cartonsPerPallet: packaging.cartonsPerPallet,
    minimumOrderMinor: l.minimumOrderMinor,
    formats: l.formats,
  };
}

/** Balance → lot → listing, for everything that moves stock between them (publish, complete, leftovers, recall). */
export async function lockStock(tx: Tx, stock: StockService, listingId: number): Promise<ListingRow> {
  const l = await tx.sellMoreListing.findUnique({ where: { id: listingId }, select: { productId: true, siteId: true, lotId: true } });
  if (!l) throw sellMoreError('NOT_FOUND');
  await stock.lock(l.productId, l.siteId, tx);
  await lockLot(tx, l.lotId);
  return lockListing(tx, listingId);
}

export async function lockListing(tx: Tx, id: number): Promise<ListingRow> {
  await tx.$queryRaw`SELECT "id" FROM "sell_more_listings" WHERE "id" = ${id} FOR UPDATE`;
  const row = await tx.sellMoreListing.findUnique({ where: { id }, include: LISTING_INCLUDE });
  if (!row) throw sellMoreError('NOT_FOUND');
  return row;
}

export async function lockOffer(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT "id" FROM "sell_more_offers" WHERE "id" = ${id} FOR UPDATE`;
  const row = await tx.sellMoreOffer.findUnique({ where: { id } });
  if (!row) throw sellMoreError('NOT_FOUND');
  return row;
}

export async function lockOrder(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT "id" FROM "sell_more_orders" WHERE "id" = ${id} FOR UPDATE`;
  const row = await tx.sellMoreOrder.findUnique({ where: { id } });
  if (!row) throw sellMoreError('NOT_FOUND');
  return row;
}

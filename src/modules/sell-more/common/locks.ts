import { Prisma } from '@prisma/client';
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

export const LISTING_INCLUDE = { formats: true, lot: true, product: true, site: true } satisfies Prisma.SellMoreListingInclude;
export type ListingRow = Prisma.SellMoreListingGetPayload<{ include: typeof LISTING_INCLUDE }>;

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

import { Prisma, Region } from '@prisma/client';
import { siteState } from '../../savers/activation/au-state';

export interface NewSiteLocation {
  /** The organisation's region. */
  region: Region | null | undefined;
  address: string | null | undefined;
  postcode?: string | null;
}

/**
 * `marketCode` and `state` for a site being created (R-MKT-01). Use it on every path that creates a site: without a
 * market a site can neither list on Savers nor trade on Sell More.
 *
 * The market has the organisation's region code (as the S1 backfill did); with no region, an address in an Australian
 * state counts as AU. The market row must exist: it is a foreign key, and a missing row must never stop a sign-up.
 */
export async function siteMarketFields(
  db: Pick<Prisma.TransactionClient, 'market'>,
  loc: NewSiteLocation,
): Promise<{ marketCode: string | null; state: string | null }> {
  const auState = siteState({ postcode: loc.postcode ?? null, address: loc.address ?? '' });
  // A bare postcode is not proof of Australia, so without a region only the address text counts.
  const addressState = loc.region ? null : siteState({ postcode: null, address: loc.address ?? '' });
  const code = loc.region ?? (addressState ? 'AU' : null);
  const state = code === 'AU' ? auState : null;
  if (!code) return { marketCode: null, state };
  const market = await db.market.findUnique({ where: { code }, select: { code: true } });
  return { marketCode: market?.code ?? null, state };
}

import { Injectable } from '@nestjs/common';
import { SellMoreDeliveryMethod, SellMoreOfferStatus, SellMoreOrderStatus, SellMoreResaleLimit } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { ListingRow, listingTerms, lockListing } from '../common/locks';
import { quantity } from '../common/packaging';
import { Tx } from '../common/sell-more-tx';
import { cleanText, mentionsName } from '../common/text-guard';
import { Problem, checkQuantity } from '../listings/listing-rules';
import { SellMoreMarketService, Shopper } from '../market/market.service';
import { sellMoreError } from '../sell-more.errors';

export const HOUR_MS = 3_600_000;

interface Purchase {
  siteId: number;
  format: ListingRow['formats'][number]['format'];
  quantity: number;
  expectedUnits?: number;
  deliveryMethod: SellMoreDeliveryMethod;
  acceptedResaleLimits: SellMoreResaleLimit[];
}

/** What Buy Now and Make an offer check in the same way (SPEC §7), on the locked listing. */
@Injectable()
export class SellMoreBuyingRules {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly market: SellMoreMarketService,
    private readonly clock: SaversClock,
  ) {}

  /** Read before the transaction, so a listing the caller can't see never gets locked. */
  async find(caller: SellMoreCaller, publicId: string): Promise<{ id: number }> {
    this.access.requirePerson(caller, 'BUYER');
    const l = await this.prisma.sellMoreListing.findUnique({ where: { publicId }, select: { id: true } });
    if (!l) throw sellMoreError('NOT_FOUND');
    return l;
  }

  /** One at a time per buying business, so parallel requests can't get past the open-request limit. */
  async lockBuyer(tx: Tx, organisationId: number): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${7_301}::int, ${organisationId}::int)`;
  }

  async prepare(tx: Tx, caller: SellMoreCaller, listingId: number, p: Purchase, offerPriceMinor?: number) {
    await this.lockBuyer(tx, caller.organisationId);
    const listing = await lockListing(tx, listingId);
    const shopper = await this.market.shopper(caller, p.siteId, tx);
    await this.market.assertVisible(shopper, listing, tx);
    this.assertTerms(shopper);
    const whole = p.format === 'WHOLE_LOT';
    const quote = checkQuantity(listingTerms(listing), p.format, p.quantity, listing.currency, offerPriceMinor);
    if (whole && p.expectedUnits !== undefined && quote.units > 0 && quote.units !== p.expectedUnits) {
      throw sellMoreError('PRICE_CHANGED', 'The size of the whole lot has changed. Check it before you continue.', { units: quote.units, lot: quantity(quote.units, listingTerms(listing)).label });
    }
    if (!listing.deliveryMethods.includes(p.deliveryMethod)) throw sellMoreError('NOT_AVAILABLE', 'The seller doesn’t offer this kind of delivery any more.');
    const missing = listing.resaleLimits.filter((r) => !p.acceptedResaleLimits.includes(r));
    if (missing.length) throw sellMoreError('RESALE_LIMIT_REQUIRED', null, { missing });
    return { listing, shopper, quote, quantity: whole ? 1 : p.quantity };
  }

  assertNoProblem(problems: readonly Problem[]): void {
    const p = problems[0];
    if (p) throw sellMoreError(p.key, p.text, p.details);
  }

  /** R-SM-BUY-07. */
  async assertBelowLimit(tx: Tx, s: Shopper): Promise<void> {
    const limit = s.market.settings.openRequestLimit;
    const orders = await tx.sellMoreOrder.count({ where: { buyerOrganisationId: s.organisationId, status: SellMoreOrderStatus.REQUESTED } });
    const offers = await tx.sellMoreOffer.count({ where: { buyerOrganisationId: s.organisationId, status: SellMoreOfferStatus.OPEN } });
    if (orders + offers >= limit) throw sellMoreError('OPEN_LIMIT', null, { limit });
  }

  /** R-SM-BUY-01/03: the answer time, never later than the listing's end. */
  deadline(s: Pick<Shopper, 'market'>, endsAt: Date | null): Date {
    const at = this.clock.now().getTime() + s.market.settings.answerHours * HOUR_MS;
    return new Date(endsAt ? Math.min(at, endsAt.getTime()) : at);
  }

  private assertTerms(s: Shopper): void {
    const version = s.market.settings.termsVersion;
    if (s.business.profile?.termsVersion !== version) throw sellMoreError('TERMS_REQUIRED', 'The Sell More terms have changed. Head office needs to accept the current version first.', { termsVersion: version });
  }

  /**
   * Text from the seller side while its name is hidden: contact details and the business's own names are refused
   * (R-SM-MKT-04, R-SM-BUY-11).
   */
  async sellerText(tx: Tx, l: { organisationId: number; siteId: number; hideSellerName: boolean }, text: string | null | undefined): Promise<string | null> {
    const clean = cleanText(text);
    if (!clean || !l.hideSellerName) return clean;
    const org = await tx.organisation.findUniqueOrThrow({ where: { id: l.organisationId }, select: { name: true, brandName: true } });
    if (mentionsName(clean, [org.name, org.brandName])) throw sellMoreError('CONTACT_IN_TEXT', 'Your business name is hidden on this listing. Remove it from the message; the buyer sees it once an order is confirmed.');
    return clean;
  }
}

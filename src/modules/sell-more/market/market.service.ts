import { Injectable } from '@nestjs/common';
import { Prisma, SellMoreBuyerAction, SellMoreFormatKey, SellMoreListingStatus, SellMoreOfferStatus, Site } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { siteState } from '../../savers/activation/au-state';
import { SaversClock } from '../../savers/savers-clock';
import { SAVERS_CATEGORIES } from '../../savers/taxonomy.constants';
import { BusinessState, SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { LISTING_INCLUDE, listingTerms } from '../common/locks';
import { likePattern, paged } from '../common/paging';
import { cleanText } from '../common/text-guard';
import { available, checkQuantity, formatViews, meetsText } from '../listings/listing-rules';
import { SellMoreErrorKey, sellMoreError } from '../sell-more.errors';
import { SellMoreMarket, SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { BuyerListing, buyerCard, buyerDetail, buyerSaving } from './buyer-view';
import { MarketFilters } from './market-filters';
import { QuoteDto } from './market.dto';
import { SellMoreParties } from './party.service';

type Db = PrismaService | Prisma.TransactionClient;

/** Who is looking, and from which site. */
export interface Shopper {
  organisationId: number;
  site: Site;
  state: string | null;
  business: BusinessState;
  market: SellMoreMarket;
}

const BUYER_INCLUDE = {
  ...LISTING_INCLUDE,
  lot: { include: { documents: { where: { status: 'READY' }, orderBy: { id: 'asc' }, select: { publicId: true, kind: true } } } },
} satisfies Prisma.SellMoreListingInclude;

const AVAILABLE = Prisma.sql`(l."totalUnits" - l."heldUnits" - l."soldUnits" - l."withdrawnUnits")`;

/** The marketplace for buyers: M11, M12, D10 (SPEC §6). Everything leaves through `buyer-view.ts`. */
@Injectable()
export class SellMoreMarketService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly settings: SellMoreSettingsService,
    private readonly parties: SellMoreParties,
    private readonly clock: SaversClock,
  ) {}

  /** Browsing needs an approved business and the permission to buy (R-SM-VER-03). */
  async shopper(caller: SellMoreCaller, siteId: number, db: Db = this.prisma): Promise<Shopper> {
    this.access.requireView(caller, 'BUYER');
    const site = await this.access.requireSite(caller, siteId, db);
    return this.shopperAt(caller.organisationId, site, db);
  }

  async shopperAt(organisationId: number, site: Site, db: Db = this.prisma): Promise<Shopper> {
    const business = await this.access.requireBuyer(organisationId, db);
    const market = await this.settings.market(site.marketCode, this.clock.now(), db);
    if (!market.live) throw sellMoreError('MARKET_NOT_LIVE');
    return { organisationId, site, state: site.state ?? siteState(site), business, market };
  }

  // ─── Search ──────────────────────────────────────────────────────────────

  async search(s: Shopper, f: MarketFilters, page: { page: number; pageSize: number }) {
    const { total, ids } = await this.ids(s, f, page);
    const [facets, cards] = await Promise.all([this.facets(s, f), this.cards(s, f, ids)]);
    return { ...paged(cards, total, page), facets };
  }

  /** New matches since a moment, for saved-search alerts. */
  async newSince(s: Shopper, f: MarketFilters, since: Date): Promise<{ count: number; first: string | null }> {
    const { total, ids } = await this.ids(s, { ...f, sort: 'NEWEST' }, { page: 1, pageSize: 1 }, [Prisma.sql`GREATEST(l."publishedAt", l."startsAt") > ${since}`]);
    if (!ids.length) return { count: 0, first: null };
    const l = await this.prisma.sellMoreListing.findUnique({ where: { id: ids[0].id }, select: { publicId: true } });
    return { count: total, first: l?.publicId ?? null };
  }

  private async ids(s: Shopper, f: MarketFilters, page: { page: number; pageSize: number }, extra: Prisma.Sql[] = []) {
    const where = Prisma.join([...this.visible(s), ...this.filters(s, f), ...extra], ' AND ');
    const [count, ids] = await Promise.all([
      this.prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS "n" FROM "sell_more_listings" l WHERE ${where}`,
      this.prisma.$queryRaw<{ id: number; distance: number | null }[]>(this.pageQuery(s, f, page, where)),
    ]);
    return { total: count[0]?.n ?? 0, ids };
  }

  /** The exact page query (the load spec EXPLAINs it). */
  pageQuery(s: Shopper, f: MarketFilters, page: { page: number; pageSize: number }, where: Prisma.Sql = Prisma.join([...this.visible(s), ...this.filters(s, f)], ' AND ')): Prisma.Sql {
    const distance = this.distance(s.site);
    const order = {
      NEAREST: Prisma.sql`"distance" ASC NULLS LAST, l."publishedAt" DESC`,
      PRICE_PER_KG: Prisma.sql`l."pricePerKgMinor" ASC NULLS LAST`,
      NEWEST: Prisma.sql`l."publishedAt" DESC`,
      ENDING: Prisma.sql`l."endsAt" ASC`,
    }[f.sort];
    return Prisma.sql`
      SELECT l."id", ${distance} AS "distance" FROM "sell_more_listings" l
      WHERE ${where} ORDER BY ${order}, l."id" DESC
      LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`;
  }

  private async cards(s: Shopper, f: MarketFilters, ids: { id: number; distance: number | null }[]) {
    const rows = await this.prisma.sellMoreListing.findMany({ where: { id: { in: ids.map((i) => i.id) } }, include: LISTING_INCLUDE });
    const sellers = await this.parties.load(rows.map((r) => r.organisationId));
    return ids.flatMap(({ id, distance }) => {
      const l = rows.find((r) => r.id === id);
      if (!l) return [];
      const card = buyerCard(l, sellers.get(l.organisationId), { distanceKm: km(distance), savingLimitPercent: s.market.settings.savingLimitPercent, formats: f.format });
      // Sold in the moment between the two queries.
      return card.price ? [card] : [];
    });
  }

  /** Counts beside the category filter: every other filter applies. */
  private async facets(s: Shopper, f: MarketFilters) {
    const where = Prisma.join([...this.visible(s), ...this.filters(s, { ...f, category: [] })], ' AND ');
    const rows = await this.prisma.$queryRaw<{ key: string; count: number }[]>`SELECT l."categoryKey" AS "key", COUNT(*)::int AS "count" FROM "sell_more_listings" l WHERE ${where} GROUP BY 1`;
    return { categories: SAVERS_CATEGORIES.flatMap((c) => rows.filter((r) => r.key === c.key).map((r) => ({ key: c.key, label: c.label, count: r.count }))) };
  }

  /** R-SM-MKT-01, R-SM-LST-11, R-SM-LST-16. `visibilityProblem` is the same rule for one listing. */
  private visible(s: Shopper): Prisma.Sql[] {
    const now = this.clock.now();
    return [
      Prisma.sql`l."status" = 'LIVE'::"SellMoreListingStatus"`,
      Prisma.sql`l."marketCode" = ${s.market.code}`,
      Prisma.sql`l."organisationId" <> ${s.organisationId}`,
      Prisma.sql`l."startsAt" <= ${now} AND l."endsAt" > ${now}`,
      Prisma.sql`EXISTS (SELECT 1 FROM "organisation_verifications" v JOIN "sell_more_profiles" p ON p."organisationId" = v."organisationId"
        WHERE v."organisationId" = l."organisationId" AND v."sellMoreStatus" = 'APPROVED'::"SellMoreVerificationStatus" AND p."sellerApprovedAt" IS NOT NULL)`,
      s.state ? Prisma.sql`(CARDINALITY(l."buyerStates") = 0 OR ${s.state} = ANY(l."buyerStates"))` : Prisma.sql`CARDINALITY(l."buyerStates") = 0`,
      ...(this.mayBuyNotHuman(s) ? [] : [Prisma.sql`l."foodUse" = 'HUMAN'::"SellMoreFoodUse"`]),
      this.canBeBought([]),
    ];
  }

  /** At least one format (of `formats`) can be ordered now: the SQL twin of `formatViews(...).status === 'ACTIVE'`. */
  private canBeBought(formats: readonly SellMoreFormatKey[]): Prisma.Sql {
    const only = formats.length ? Prisma.sql`AND f."format"::text = ANY(${[...formats]}::text[])` : Prisma.empty;
    return Prisma.sql`EXISTS (
      SELECT 1 FROM "sell_more_listing_formats" f
      CROSS JOIN LATERAL (SELECT
        CASE f."format"::text WHEN 'UNIT' THEN 1 WHEN 'CARTON' THEN l."unitsPerCarton" WHEN 'PALLET' THEN l."unitsPerCarton" * l."cartonsPerPallet" END AS "size",
        COALESCE(f."multipleOf", 1) AS "step") x
      WHERE f."listingId" = l."id" AND f."enabled" AND f."status" = 'ACTIVE'::"SellMoreFormatStatus" ${only}
        AND CASE WHEN f."format" = 'WHOLE_LOT'::"SellMoreFormatKey"
          THEN ${AVAILABLE} > 0 AND NOT EXISTS (SELECT 1 FROM "sell_more_stock_holds" h WHERE h."listingId" = l."id" AND h."status" = 'ACTIVE'::"SellMoreHoldStatus" AND NOT h."committed")
          ELSE (${AVAILABLE} / x."size" / x."step") * x."step"
            >= CEIL(GREATEST(f."minQuantity", CEIL(l."minimumOrderMinor"::numeric / NULLIF(f."priceMinor", 0))) / x."step") * x."step"
        END)`;
  }

  private filters(s: Shopper, f: MarketFilters): Prisma.Sql[] {
    const like = f.q ? likePattern(f.q) : null;
    const categories = f.q ? SAVERS_CATEGORIES.filter((c) => c.label.toLowerCase().includes((f.q as string).toLowerCase())).map((c) => c.key as string) : [];
    const point = pointOf(s.site);
    return [
      // A seller's name is only searchable when it is shown: finding a hidden listing by name would give it away.
      ...(like
        ? [
            Prisma.sql`(l."title" ILIKE ${like} OR l."categoryKey" = ANY(${categories}::text[]) OR (NOT l."hideSellerName" AND EXISTS (
              SELECT 1 FROM "organisations" o WHERE o."id" = l."organisationId" AND COALESCE(NULLIF(TRIM(o."brandName"), ''), o."name") ILIKE ${like})))`,
          ]
        : []),
      ...(f.category.length ? [Prisma.sql`l."categoryKey" = ANY(${f.category}::text[])`] : []),
      ...(f.distanceKm && point ? [Prisma.sql`ST_DWithin(l."location", ${point}, ${f.distanceKm * 1000})`] : []),
      ...(f.state ? [Prisma.sql`l."state" = ${f.state}`] : []),
      ...(f.format.length ? [this.canBeBought(f.format)] : []),
      ...(f.storage.length ? [Prisma.sql`l."storage"::text = ANY(${f.storage}::text[])`] : []),
      ...(f.delivery.length ? [Prisma.sql`l."deliveryMethods"::text[] && ${f.delivery}::text[]`] : []),
    ];
  }

  private distance(site: Site): Prisma.Sql {
    const point = pointOf(site);
    return point ? Prisma.sql`ST_Distance(l."location", ${point})` : Prisma.sql`NULL::float8`;
  }

  // ─── One listing ─────────────────────────────────────────────────────────

  private mayBuyNotHuman(s: Shopper): boolean {
    const m = s.market.settings;
    const type = s.business.profile?.businessType;
    return m.notHumanEnabled && Boolean(type && m.notHumanBusinessTypes.includes(type)) && Boolean(s.state && m.notHumanStates.includes(s.state));
  }

  /** Why this buyer can't have this listing, or null. Used by the page, the quote, Buy Now, offers and questions. */
  visibilityProblem(s: Shopper, l: BuyerListing, sellerApproved: boolean): SellMoreErrorKey | null {
    const now = this.clock.now();
    if (l.organisationId === s.organisationId) return 'OWN_LISTING';
    if (l.status === SellMoreListingStatus.DRAFT || l.marketCode !== s.market.code) return 'NOT_FOUND';
    if (l.foodUse === 'NOT_HUMAN' && !this.mayBuyNotHuman(s)) return 'NOT_FOUND';
    if (l.buyerStates.length > 0 && !(s.state && l.buyerStates.includes(s.state))) return 'REGION_NOT_ALLOWED';
    const open = l.status === SellMoreListingStatus.LIVE || l.status === SellMoreListingStatus.SOLD_OUT;
    if (!open || !sellerApproved || !l.startsAt || l.startsAt > now || !l.endsAt || l.endsAt <= now) return 'NOT_AVAILABLE';
    return null;
  }

  async load(s: Shopper, publicId: string, db: Db = this.prisma): Promise<BuyerListing> {
    const l = await db.sellMoreListing.findUnique({ where: { publicId }, include: BUYER_INCLUDE });
    if (!l) throw sellMoreError('NOT_FOUND');
    await this.assertVisible(s, l, db);
    return l;
  }

  async assertVisible(s: Shopper, l: BuyerListing, db: Db = this.prisma): Promise<void> {
    const seller = await this.access.business(l.organisationId, db);
    const problem = this.visibilityProblem(s, l, this.access.sellBlocker(seller) === null);
    if (problem) throw sellMoreError(problem);
  }

  async detail(caller: SellMoreCaller, publicId: string, siteId: number) {
    const s = await this.shopper(caller, siteId);
    const l = await this.load(s, publicId);
    const [seller, flag, offer, distance] = await Promise.all([
      this.parties.one(l.organisationId),
      this.prisma.sellMoreSavingFlag.findUnique({ where: { listingId_buyerOrganisationId: { listingId: l.id, buyerOrganisationId: s.organisationId } }, select: { id: true } }),
      this.prisma.sellMoreOffer.findFirst({ where: { listingId: l.id, buyerOrganisationId: s.organisationId, status: SellMoreOfferStatus.OPEN }, select: { publicId: true } }),
      this.prisma.$queryRaw<{ distance: number | null }[]>`SELECT ${this.distance(s.site)} AS "distance" FROM "sell_more_listings" l WHERE l."id" = ${l.id}`,
    ]);
    const limit = s.market.settings.savingLimitPercent;
    const buyable = formatViews(listingTerms(l)).some((f) => f.status === 'ACTIVE');
    const can = (a: SellMoreBuyerAction) => caller.mayBuy && l.buyersCan.includes(a);
    return {
      ...buyerDetail(l, seller, { distanceKm: km(distance[0]?.distance ?? null), savingLimitPercent: limit, answerHours: s.market.settings.answerHours }),
      maxRounds: s.market.settings.maxRounds,
      alreadyFlagged: flag !== null,
      myOpenOfferId: offer?.publicId ?? null,
      actions: [
        ...(buyable && can(SellMoreBuyerAction.BUY_NOW) ? ['BUY_NOW'] : []),
        ...(buyable && !offer && can(SellMoreBuyerAction.OFFER) ? ['OFFER'] : []),
        ...(can(SellMoreBuyerAction.QUESTION) ? ['QUESTION'] : []),
        ...(caller.mayBuy && !flag && buyerSaving(l, limit).shown ? ['FLAG_SAVING'] : []),
      ],
    };
  }

  /** M12 "Your order" and M13 totals: the same rules as buying, without changing anything. */
  async quote(caller: SellMoreCaller, publicId: string, dto: QuoteDto) {
    const s = await this.shopper(caller, dto.siteId);
    const l = await this.load(s, publicId);
    const terms = listingTerms(l);
    const r = checkQuantity(terms, dto.format, dto.quantity, l.currency, dto.offerPriceMinor);
    const problems = r.problems.map((p) => ({ code: `SELL_MORE_${p.key}`, text: p.text }));
    if (dto.offerPriceMinor !== undefined && r.units > 0) {
      const asking = l.formats.find((f) => f.format === dto.format)?.priceMinor ?? 0;
      if (dto.offerPriceMinor < 1) problems.unshift({ code: 'SELL_MORE_INVALID_PRICE', text: 'Enter the price you want to offer.' });
      else if (dto.offerPriceMinor >= asking) problems.unshift({ code: 'SELL_MORE_INVALID_PRICE', text: 'Your offer needs to be below the asking price.' });
    }
    const taxMinor = Math.round((r.goodsMinor * s.market.taxRateBps) / 10_000);
    return {
      ok: problems.length === 0,
      problems,
      units: r.units,
      goodsMinor: r.goodsMinor,
      askingMinor: r.askingMinor,
      taxMinor,
      totalMinor: r.goodsMinor + taxMinor,
      meetsMinimum: r.meetsMinimum,
      messages: r.meetsMinimum ? [meetsText(terms, dto.format, l.currency)] : [],
      available: available(l),
      currency: l.currency,
    };
  }

  /** R-SM-MKT-07: once per business and listing; an admin decides. */
  async flagSaving(caller: SellMoreCaller, publicId: string, note: string | null): Promise<void> {
    this.access.requirePerson(caller, 'BUYER');
    await this.access.requireBuyer(caller.organisationId);
    const l = await this.prisma.sellMoreListing.findUnique({ where: { publicId } });
    if (!l || l.status === SellMoreListingStatus.DRAFT) throw sellMoreError('NOT_FOUND');
    if (l.organisationId === caller.organisationId) throw sellMoreError('OWN_LISTING');
    await this.prisma.sellMoreSavingFlag.createMany({
      data: [{ listingId: l.id, buyerOrganisationId: caller.organisationId, userId: caller.userId, note: cleanText(note, { allowContact: true }) }],
      skipDuplicates: true,
    });
  }
}

function pointOf(site: Site): Prisma.Sql | null {
  return site.latitude === null || site.longitude === null ? null : Prisma.sql`ST_SetSRID(ST_MakePoint(${site.longitude}, ${site.latitude}), 4326)::geography`;
}

/** Whole kilometres (R-SM-MKT-02): an exact distance would help someone find a hidden seller. */
function km(metres: number | null): number | null {
  return metres === null ? null : Math.round(metres / 1000);
}

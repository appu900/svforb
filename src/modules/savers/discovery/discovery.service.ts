import { Injectable } from '@nestjs/common';
import { FoodDateType, FoodType, Prisma, ProductKind, StorageKind, VenueType } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { saving } from '../listings/listing.rules';
import { listingNotAvailable } from '../savers.errors';
import { SaversClock } from '../savers-clock';
import { toSiteRef } from '../site-ref';
import { SAVERS_CATEGORIES } from '../taxonomy.constants';
import {
  DiscoverFilters,
  DiscoverSort,
  GeoPoint,
  Paginated,
  SaversCard,
  SaversOfferDetail,
  SaversShop,
  SaversShopSummary,
} from './discovery.types';

interface OfferRow {
  publicId: string;
  siteId: number;
  siteName: string;
  businessName: string;
  venueType: VenueType | null;
  kind: ProductKind;
  name: string;
  imageUrl: string | null;
  categoryKey: string;
  foodType: FoodType;
  referencePriceMinor: number;
  saverPriceMinor: number;
  currency: string;
  remaining: number;
  collectionStart: Date;
  collectionEnd: Date;
  tz: string;
  lat: number;
  lng: number;
  distance: number | null;
  description: string;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  typicalContents: string[];
  storage: StorageKind;
  instructions: string | null;
  foodDateType: FoodDateType;
  foodDate: Date | null;
  foodDateTime: string | null;
  maxPerCustomer: number | null;
  address: string;
  postcode: string | null;
  siteLat: number | null;
  siteLng: number | null;
  collectionInstructions: string | null;
}

interface SiteRow {
  id: number;
  name: string;
  businessName: string;
  venueType: VenueType | null;
  address: string;
  postcode: string | null;
  lat: number | null;
  lng: number | null;
  tz: string;
  distance: number | null;
}

/** Units still for sale (R-INV-01). */
const REMAINING = Prisma.sql`(l."quantityTotal" - l."quantitySold" - l."quantityReserved" - l."quantityWithdrawn")`;
/** The site's IANA zone, else its market's default. */
const TZ = Prisma.sql`COALESCE(s."timezone", m."timezoneDefault")`;
const SITE_NAME = Prisma.sql`COALESCE(s."name", s."organisationName")`;
const BUSINESS_NAME = Prisma.sql`COALESCE(o."brandName", o."name")`;
/** Where a site is: its stored point, else its lat/lng. */
const SITE_POINT = Prisma.sql`COALESCE(s."location", CASE WHEN s."latitude" IS NOT NULL AND s."longitude" IS NOT NULL
  THEN ST_SetSRID(ST_MakePoint(s."longitude", s."latitude"), 4326)::geography END)`;

function geography(p: GeoPoint): Prisma.Sql {
  return Prisma.sql`ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography`;
}

/** `%`, `_` and `\` are literal in a search box. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Consumer discovery over PostGIS (SPEC §6, R-DSC-01..04, CONTRACT §C). Only offers people can buy right now are
 * ever returned: LIVE, units left, collection window not over, site active and its market LIVE (R-DSC-04 hides
 * sold-out, paused, ended, scheduled and draft listings). Radius search is `ST_DWithin` on the listing's location
 * (GIST index `savers_listings_location_gist_idx`); "today" / "tomorrow" are each site's local day.
 */
@Injectable()
export class DiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
  ) {}

  async discover(f: DiscoverFilters): Promise<Paginated<SaversCard>> {
    const where = this.discoverWhere(f, this.clock.now());
    const { rows, total } = await this.page(where, f.point, this.order(f.sort), f.page, f.pageSize);
    return paginated(rows.map((r) => card(r)), f.page, f.pageSize, total);
  }

  /** The exact page query `discover` runs (the S6 spec EXPLAINs it to prove the GIST index is used). */
  discoverQuery(f: DiscoverFilters): Prisma.Sql {
    return this.selectSql(this.discoverWhere(f, this.clock.now()), f.point, this.order(f.sort), f.pageSize, (f.page - 1) * f.pageSize);
  }

  private discoverWhere(f: DiscoverFilters, now: Date): Prisma.Sql[] {
    return [
      ...this.available(now),
      ...this.filters(f, now),
      Prisma.sql`ST_DWithin(l."location", ${geography(f.point)}, ${f.radiusKm * 1000})`,
    ];
  }

  /** C06A/C06B. Anything not buyable now → 404 `SAVERS_LISTING_NOT_AVAILABLE` (R-DSC-04). */
  async offer(publicId: string, point: GeoPoint | null): Promise<SaversOfferDetail> {
    const now = this.clock.now();
    const rows = await this.select([...this.available(now), Prisma.sql`l."publicId" = ${publicId}`], point, Prisma.sql`l."id"`, 1, 0);
    if (!rows.length) throw listingNotAvailable();
    return detail(rows[0]);
  }

  /** Favourites C15 shop page: the shop and its live offers, ending soonest first. Unknown or not selling → null. */
  async shop(siteId: number, point: GeoPoint | null, page: number, pageSize: number): Promise<SaversShop | null> {
    const [site] = await this.sites([siteId], point);
    if (!site) return null;
    const now = this.clock.now();
    const { rows, total } = await this.page(
      [...this.available(now), Prisma.sql`l."siteId" = ${siteId}`],
      point,
      this.order('ENDING_SOON'),
      page,
      pageSize,
    );
    return {
      siteRef: toSiteRef(site.id),
      name: site.name,
      businessName: site.businessName,
      businessType: site.venueType,
      address: site.address,
      postcode: site.postcode,
      lat: site.lat,
      lng: site.lng,
      siteTimezone: site.tz,
      distanceMeters: metres(site.distance),
      offers: paginated(rows.map((r) => card(r)), page, pageSize, total),
    };
  }

  /** Favourites C15 list: one row per known shop, in the order asked; unknown refs are left out. */
  async shopSummaries(siteIds: number[], point: GeoPoint | null): Promise<SaversShopSummary[]> {
    if (!siteIds.length) return [];
    const sites = await this.sites(siteIds, point);
    if (!sites.length) return [];
    const now = this.clock.now();
    const counts = await this.prisma.$queryRaw<{ siteId: number; n: number }[]>`
      SELECT l."siteId" AS "siteId", COUNT(*)::int AS n
      FROM "savers_listings" l
      JOIN "sites" s ON s."id" = l."siteId"
      JOIN "markets" m ON m."code" = s."marketCode"
      WHERE ${Prisma.join(this.available(now), ' AND ')} AND l."siteId" = ANY(${sites.map((s) => s.id)}::int[])
      GROUP BY l."siteId"`;
    const bySite = new Map(counts.map((c) => [c.siteId, c.n]));
    const byId = new Map(sites.map((s) => [s.id, s]));
    return [...new Set(siteIds)]
      .map((id) => byId.get(id))
      .filter((s): s is SiteRow => s !== undefined)
      .map((s) => ({
        siteRef: toSiteRef(s.id),
        name: s.name,
        businessName: s.businessName,
        businessType: s.venueType,
        distanceMeters: metres(s.distance),
        liveOfferCount: bySite.get(s.id) ?? 0,
      }));
  }

  // ─── SQL ──────────────────────────────────────────────────────────────────

  /** R-DSC-04: buyable right now. Needs aliases l (listing), s (site), m (market). */
  private available(now: Date): Prisma.Sql[] {
    return [
      Prisma.sql`l."status" = 'LIVE'::"SaversListingStatus"`,
      Prisma.sql`l."availableFrom" <= ${now}`,
      Prisma.sql`l."collectionEnd" > ${now}`,
      Prisma.sql`${REMAINING} > 0`,
      Prisma.sql`l."location" IS NOT NULL`,
      Prisma.sql`s."isActive" = true`,
      Prisma.sql`m."status" = 'LIVE'::"MarketStatus"`,
    ];
  }

  private filters(f: DiscoverFilters, now: Date): Prisma.Sql[] {
    const out: Prisma.Sql[] = [];
    const localToday = Prisma.sql`(${now}::timestamptz AT TIME ZONE ${TZ})::date`;
    if (f.kind) out.push(Prisma.sql`l."kind" = ${f.kind}::"ProductKind"`);
    if (f.foodType) out.push(Prisma.sql`l."foodType" = ${f.foodType}::"FoodType"`);
    if (f.categories?.length) out.push(Prisma.sql`l."categoryKey" = ANY(${f.categories}::text[])`);
    if (f.businessTypes?.length) out.push(Prisma.sql`o."venueType"::text = ANY(${f.businessTypes}::text[])`);
    if (f.dietary?.length) out.push(Prisma.sql`l."dietary" @> ${f.dietary}::text[]`);
    if (f.siteIds?.length) out.push(Prisma.sql`l."siteId" = ANY(${f.siteIds}::int[])`);
    if (f.maxPriceMinor !== undefined) out.push(Prisma.sql`l."saverPriceMinor" <= ${f.maxPriceMinor}`);
    if (f.minSavingPct !== undefined) {
      // Same rounding as listing.rules saving(): half up on a positive value.
      out.push(Prisma.sql`l."referencePriceMinor" > 0 AND ROUND(((l."referencePriceMinor" - l."saverPriceMinor") * 100.0) / l."referencePriceMinor") >= ${f.minSavingPct}`);
    }
    const startDay = Prisma.sql`(l."collectionStart" AT TIME ZONE ${TZ})::date`;
    if (f.collection === 'NOW') out.push(Prisma.sql`l."collectionStart" <= ${now}`);
    if (f.collection === 'TODAY') out.push(Prisma.sql`${startDay} = ${localToday}`);
    if (f.collection === 'TOMORROW') out.push(Prisma.sql`${startDay} = ${localToday} + 1`);
    if (f.useBy === 'TODAY') out.push(Prisma.sql`l."foodDateType" = 'USE_BY'::"FoodDateType" AND l."foodDate" = ${localToday}`);
    if (f.useBy === 'TOMORROW') {
      out.push(Prisma.sql`NOT (l."foodDateType" = 'USE_BY'::"FoodDateType" AND l."foodDate" IS NOT NULL AND l."foodDate" <= ${localToday})`);
    }
    if (f.q) {
      const like = likePattern(f.q);
      const needle = f.q.toLowerCase();
      const categoryKeys = SAVERS_CATEGORIES.filter((c) => c.label.toLowerCase().includes(needle)).map((c) => c.key);
      out.push(Prisma.sql`(l."name" ILIKE ${like} OR ${SITE_NAME} ILIKE ${like} OR ${BUSINESS_NAME} ILIKE ${like}
        OR l."categoryKey" = ANY(${categoryKeys}::text[]))`);
    }
    return out;
  }

  private order(sort: DiscoverSort): Prisma.Sql {
    const distance = Prisma.sql`"distance" ASC NULLS LAST`;
    switch (sort) {
      case 'ENDING_SOON':
        return Prisma.sql`l."collectionEnd" ASC, ${distance}, l."id" ASC`;
      case 'BIGGEST_SAVING':
        return Prisma.sql`(l."referencePriceMinor" - l."saverPriceMinor") DESC, ${distance}, l."id" ASC`;
      case 'LOWEST_PRICE':
        return Prisma.sql`l."saverPriceMinor" ASC, ${distance}, l."id" ASC`;
      case 'NEAREST':
      default:
        return Prisma.sql`${distance}, l."id" ASC`;
    }
  }

  private async page(where: Prisma.Sql[], point: GeoPoint | null, order: Prisma.Sql, page: number, pageSize: number) {
    const [rows, [{ total }]] = await Promise.all([
      this.select(where, point, order, pageSize, (page - 1) * pageSize),
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT COUNT(*)::int AS total
        FROM "savers_listings" l
        JOIN "sites" s ON s."id" = l."siteId"
        JOIN "markets" m ON m."code" = s."marketCode"
        JOIN "organisations" o ON o."id" = l."organisationId"
        WHERE ${Prisma.join(where, ' AND ')}`,
    ]);
    return { rows, total };
  }

  private select(where: Prisma.Sql[], point: GeoPoint | null, order: Prisma.Sql, limit: number, offset: number): Promise<OfferRow[]> {
    return this.prisma.$queryRaw<OfferRow[]>(this.selectSql(where, point, order, limit, offset));
  }

  private selectSql(where: Prisma.Sql[], point: GeoPoint | null, order: Prisma.Sql, limit: number, offset: number): Prisma.Sql {
    const distance = point ? Prisma.sql`ST_Distance(l."location", ${geography(point)})` : Prisma.sql`NULL::float8`;
    return Prisma.sql`
      SELECT l."publicId", l."siteId", ${SITE_NAME} AS "siteName", ${BUSINESS_NAME} AS "businessName",
             o."venueType", l."kind", l."name", l."imageUrl", l."categoryKey", l."foodType",
             l."referencePriceMinor", l."saverPriceMinor", l."currency", ${REMAINING}::int AS "remaining",
             l."collectionStart", l."collectionEnd", ${TZ} AS "tz",
             ST_Y(l."location"::geometry) AS "lat", ST_X(l."location"::geometry) AS "lng", ${distance} AS "distance",
             l."description", l."allergens", l."mayContainAllergens", l."dietary", l."typicalContents", l."storage",
             l."instructions", l."foodDateType", l."foodDate", l."foodDateTime", l."maxPerCustomer",
             s."address", s."postcode", s."latitude" AS "siteLat", s."longitude" AS "siteLng", s."collectionInstructions"
      FROM "savers_listings" l
      JOIN "sites" s ON s."id" = l."siteId"
      JOIN "markets" m ON m."code" = s."marketCode"
      JOIN "organisations" o ON o."id" = l."organisationId"
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY ${order}
      LIMIT ${limit} OFFSET ${offset}`;
  }

  /** Shops that sell on Savers (selected in B00), active, in a LIVE market. */
  private sites(siteIds: number[], point: GeoPoint | null): Promise<SiteRow[]> {
    const distance = point ? Prisma.sql`ST_Distance(${SITE_POINT}, ${geography(point)})` : Prisma.sql`NULL::float8`;
    return this.prisma.$queryRaw<SiteRow[]>`
      SELECT s."id", ${SITE_NAME} AS "name", ${BUSINESS_NAME} AS "businessName", o."venueType",
             s."address", s."postcode", s."latitude" AS "lat", s."longitude" AS "lng", ${TZ} AS "tz", ${distance} AS "distance"
      FROM "sites" s
      JOIN "savers_sites" ss ON ss."siteId" = s."id"
      JOIN "markets" m ON m."code" = s."marketCode"
      JOIN "organisations" o ON o."id" = s."organisationId"
      WHERE s."id" = ANY(${siteIds}::int[]) AND s."isActive" = true AND m."status" = 'LIVE'::"MarketStatus"`;
  }
}

function metres(distance: number | null): number | null {
  return distance === null ? null : Math.round(distance);
}

function paginated<T>(rows: T[], page: number, pageSize: number, total: number): Paginated<T> {
  return { rows, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}

function card(r: OfferRow): SaversCard {
  return {
    id: r.publicId,
    siteRef: toSiteRef(r.siteId),
    siteName: r.siteName,
    businessName: r.businessName,
    businessType: r.venueType,
    kind: r.kind,
    name: r.name,
    imageUrl: r.imageUrl,
    categoryKey: r.categoryKey,
    foodType: r.foodType,
    referencePriceMinor: r.referencePriceMinor,
    saverPriceMinor: r.saverPriceMinor,
    ...saving(r.referencePriceMinor, r.saverPriceMinor),
    currency: r.currency,
    remaining: r.remaining,
    collectionStart: r.collectionStart.toISOString(),
    collectionEnd: r.collectionEnd.toISOString(),
    siteTimezone: r.tz,
    lat: r.lat,
    lng: r.lng,
    distanceMeters: metres(r.distance),
  };
}

function detail(r: OfferRow): SaversOfferDetail {
  return {
    ...card(r),
    description: r.description,
    allergens: r.allergens,
    mayContainAllergens: r.mayContainAllergens,
    dietary: r.dietary,
    typicalContents: r.typicalContents,
    storage: r.storage,
    instructions: r.instructions,
    foodDateType: r.foodDateType,
    foodDate: r.foodDate ? r.foodDate.toISOString().slice(0, 10) : null,
    foodDateTime: r.foodDateTime,
    maxPerCustomer: r.maxPerCustomer,
    site: {
      siteRef: toSiteRef(r.siteId),
      name: r.siteName,
      businessName: r.businessName,
      businessType: r.venueType,
      address: r.address,
      postcode: r.postcode,
      lat: r.siteLat,
      lng: r.siteLng,
      siteTimezone: r.tz,
      collectionInstructions: r.collectionInstructions,
    },
  };
}

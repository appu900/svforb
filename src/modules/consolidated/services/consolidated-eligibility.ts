import { Injectable } from '@nestjs/common';
import { OrgType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CharityRef, isCharityOrgType, roundKm, suburbOf } from './consolidated-charity-ref';

/**
 * BR1 / BR2: which charity sites may be asked to collect from a collection point.
 * docs/preferred-charities/SPEC.md §3.
 *
 * The rule is a pure function so it can be tested without a database. The SQL
 * only fetches candidates with their distance; it never decides on its own.
 */

/** Same fallback the nearby feed and the new-listing alert use. */
export const DEFAULT_CHARITY_RADIUS_KM = 50;

export type IneligibleReason = 'OUT_OF_RANGE' | 'INACTIVE' | 'NOT_A_CHARITY' | 'NOT_FOUND';

/**
 * BR1: the charity's own pickup distance. The charity app edits
 * `Site.pickupRadiusKm` (PATCH /charity/locations/:id); the org-level prefs are
 * the legacy fallback, then the platform default.
 */
export function charityRadiusKm(
  site: { pickupRadiusKm: number | null | undefined },
  prefs: { radiusKm: number | null | undefined } | null | undefined,
): number {
  const candidates = [site.pickupRadiusKm, prefs?.radiusKm];
  for (const value of candidates) {
    if (value != null && Number.isFinite(value) && value > 0) return value;
  }
  return DEFAULT_CHARITY_RADIUS_KM;
}

export interface EligibilityFacts {
  found: boolean;
  orgType: OrgType | null;
  isActive: boolean;
  deactivatedAt: Date | null;
  lat: number | null;
  lng: number | null;
  /** From the collection point, not the host site's address (BR1). */
  distanceKm: number | null;
  radiusKm: number;
}

/** Tolerance for float noise at the boundary: exactly the radius is eligible. */
const BOUNDARY_EPSILON_KM = 1e-6;

/** Null when eligible; otherwise the first reason it is not (SPEC §9.1). */
export function eligibilityReason(facts: EligibilityFacts): IneligibleReason | null {
  if (!facts.found) return 'NOT_FOUND';
  // BR2: food for people only.
  if (!isCharityOrgType(facts.orgType)) return 'NOT_A_CHARITY';
  // BR2: deactivated sites, and sites we cannot place on a map, cannot collect.
  if (!facts.isActive || facts.deactivatedAt != null || facts.lat == null || facts.lng == null) {
    return 'INACTIVE';
  }
  // BR1: the point must be within the charity's own distance. Equal is in range.
  if (facts.distanceKm == null || facts.distanceKm > facts.radiusKm + BOUNDARY_EPSILON_KM) {
    return 'OUT_OF_RANGE';
  }
  return null;
}

/** One charity site as the picker and the re-checks need it. */
export interface CharityCandidate {
  siteId: number;
  orgId: number;
  name: string;
  siteName: string;
  address: string | null;
  suburb: string | null;
  acceptsChilledFood: boolean | null;
  distanceKm: number | null;
  radiusKm: number;
  reason: IneligibleReason | null;
}

export function toCharityRef(c: CharityCandidate): CharityRef {
  return {
    siteId: c.siteId,
    orgId: c.orgId,
    name: c.name,
    suburb: c.suburb,
    distanceKm: roundKm(c.distanceKm),
    acceptsChilledFood: c.acceptsChilledFood,
  };
}

/** Case-insensitive match on charity name, site name or address (suburb), SPEC §9.1 `q`. */
export function matchesQuery(c: CharityCandidate, q: string | null | undefined): boolean {
  const needle = (q ?? '').trim().toLowerCase();
  if (!needle) return true;
  return [c.name, c.siteName, c.suburb, c.address]
    .some((field) => (field ?? '').toLowerCase().includes(needle));
}

/** Nearest first; the name settles ties so the order is stable. */
export function byDistance(a: { distanceKm: number | null; name: string }, b: { distanceKm: number | null; name: string }) {
  const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
  const dbb = b.distanceKm ?? Number.POSITIVE_INFINITY;
  return da - dbb || a.name.localeCompare(b.name);
}

export interface CollectionPointLocation {
  lat: number;
  lng: number;
}

type CandidateRow = {
  siteId: number;
  orgId: number;
  orgName: string;
  orgType: OrgType;
  siteName: string | null;
  address: string | null;
  isActive: boolean;
  deactivatedAt: Date | null;
  latitude: number | null;
  longitude: number | null;
  pickupRadiusKm: number | null;
  prefsRadiusKm: number | null;
  acceptsChilledFood: boolean | null;
  distanceKm: number | string | null;
};

type Db = Pick<PrismaService, '$queryRaw'> | Prisma.TransactionClient;

/**
 * The one query behind the picker (BR1, BR2), the save-time validation and the
 * sweep's re-check (SPEC §8). Distance is PostGIS geography distance from the
 * collection point to the charity site.
 */
@Injectable()
export class ConsolidatedEligibilityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Without `siteIds`: every eligible charity site for the point.
   * With `siteIds`: exactly those sites (eligible or not, with a reason), in the
   * order given — the BR10/BR12 re-check. Unknown ids come back as NOT_FOUND.
   */
  async eligibleCharitySites(
    point: CollectionPointLocation,
    opts: { siteIds?: number[] } = {},
    db: Db = this.prisma,
  ): Promise<CharityCandidate[]> {
    const distance = Prisma.sql`
      CASE WHEN s.latitude IS NULL OR s.longitude IS NULL THEN NULL ELSE
        ST_Distance(
          ST_SetSRID(ST_MakePoint(s.longitude, s.latitude), 4326)::geography,
          ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography
        ) / 1000
      END`;

    const select = Prisma.sql`
      SELECT
        s.id AS "siteId",
        s."organisationId" AS "orgId",
        o.name AS "orgName",
        o."organizationType" AS "orgType",
        COALESCE(NULLIF(s.name, ''), s."organisationName") AS "siteName",
        s.address AS "address",
        s."isActive" AS "isActive",
        s."deactivatedAt" AS "deactivatedAt",
        s.latitude AS "latitude",
        s.longitude AS "longitude",
        s."pickupRadiusKm" AS "pickupRadiusKm",
        p."radiusKm" AS "prefsRadiusKm",
        s."acceptsChilledFood" AS "acceptsChilledFood",
        ${distance} AS "distanceKm"
      FROM sites s
      JOIN organisations o ON o.id = s."organisationId"
      LEFT JOIN charity_pickup_prefs p ON p."organisationId" = s."organisationId"`;

    let rows: CandidateRow[];
    if (opts.siteIds) {
      const ids = [...new Set(opts.siteIds)];
      rows = ids.length
        ? await db.$queryRaw<CandidateRow[]>`${select} WHERE s.id IN (${Prisma.join(ids)})`
        : [];
    } else {
      // A cheap superset (charity, active, located, within its radius plus a
      // metre). eligibilityReason() below makes the decision.
      rows = await db.$queryRaw<CandidateRow[]>`${select}
        WHERE o."organizationType" IN ('CHARITY', 'CHARITY_SINGLE', 'CHARITY_MULTI')
          AND s."isActive" = true
          AND s."deactivatedAt" IS NULL
          AND s.latitude IS NOT NULL
          AND s.longitude IS NOT NULL
          AND ST_DWithin(
            ST_SetSRID(ST_MakePoint(s.longitude, s.latitude), 4326)::geography,
            ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography,
            COALESCE(NULLIF(s."pickupRadiusKm", 0), NULLIF(p."radiusKm", 0), ${DEFAULT_CHARITY_RADIUS_KM}) * 1000 + 1
          )`;
    }

    const candidates = rows.map((row) => toCandidate(row));
    if (!opts.siteIds) return candidates.filter((c) => c.reason === null).sort(byDistance);

    const byId = new Map(candidates.map((c) => [c.siteId, c]));
    return [...new Set(opts.siteIds)].map((id) => byId.get(id) ?? notFound(id));
  }
}

function toCandidate(row: CandidateRow): CharityCandidate {
  const radiusKm = charityRadiusKm({ pickupRadiusKm: row.pickupRadiusKm }, { radiusKm: row.prefsRadiusKm });
  const distanceKm = row.distanceKm == null ? null : Number(row.distanceKm);
  return {
    siteId: Number(row.siteId),
    orgId: Number(row.orgId),
    name: row.orgName,
    siteName: row.siteName ?? row.orgName,
    address: row.address,
    suburb: suburbOf(row.address),
    acceptsChilledFood: row.acceptsChilledFood,
    distanceKm,
    radiusKm,
    reason: eligibilityReason({
      found: true,
      orgType: row.orgType,
      isActive: row.isActive,
      deactivatedAt: row.deactivatedAt,
      lat: row.latitude,
      lng: row.longitude,
      distanceKm,
      radiusKm,
    }),
  };
}

function notFound(siteId: number): CharityCandidate {
  return {
    siteId, orgId: 0, name: '', siteName: '', address: null, suburb: null,
    acceptsChilledFood: null, distanceKm: null, radiusKm: DEFAULT_CHARITY_RADIUS_KM, reason: 'NOT_FOUND',
  };
}

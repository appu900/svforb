import { OrgRole, OrgType, Prisma, SiteRole } from '@prisma/client';

/**
 * Small pure helpers shared by every Preferred-charities read model
 * (docs/preferred-charities/SPEC.md §9).
 */

/** BR2: organisations that take food for people. Farmers and animal feed are excluded. */
export const CHARITY_ORG_TYPES: readonly OrgType[] = [
  OrgType.CHARITY,
  OrgType.CHARITY_SINGLE,
  OrgType.CHARITY_MULTI,
];

export function isCharityOrgType(type: OrgType | null | undefined): boolean {
  return type != null && CHARITY_ORG_TYPES.includes(type);
}

/** `CharityRef` in SPEC §9. */
export interface CharityRef {
  siteId: number;
  orgId: number;
  name: string;
  suburb: string | null;
  distanceKm: number | null;
  acceptsChilledFood: boolean | null;
}

const STATES = '(?:VIC|NSW|QLD|SA|WA|TAS|NT|ACT|Victoria|New South Wales|Queensland|South Australia|Western Australia|Tasmania|Northern Territory|Australian Capital Territory)';
const COUNTRY = /^(australia|new zealand|au|nz)$/i;
const STATE_POSTCODE_ONLY = new RegExp(`^${STATES}?\\s*\\d{4}$|^${STATES}$`, 'i');
const TRAILING_STATE_POSTCODE = new RegExp(`\\s+${STATES}?\\s*\\d{4}$|\\s+${STATES}$`, 'i');

/**
 * The suburb, read from a free-text address. Sites store no separate suburb, so
 * this takes the locality part of "137 Beach Street, Port Melbourne VIC 3207,
 * Australia" → "Port Melbourne". Returns null when the address has no locality part.
 */
export function suburbOf(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
  while (parts.length > 1 && COUNTRY.test(parts[parts.length - 1])) parts.pop();
  while (parts.length > 1 && STATE_POSTCODE_ONLY.test(parts[parts.length - 1])) parts.pop();
  if (parts.length < 2) {
    // "Port Melbourne VIC 3207" on its own still names the suburb; a bare street does not.
    const only = parts[0] ?? '';
    if (!TRAILING_STATE_POSTCODE.test(only) || /^\d/.test(only)) return null;
    return only.replace(TRAILING_STATE_POSTCODE, '').trim() || null;
  }
  const locality = parts[parts.length - 1].replace(TRAILING_STATE_POSTCODE, '').trim();
  return locality || null;
}

/** One decimal place, as the picker shows it ("0.2 km"). */
export function roundKm(km: number | null | undefined): number | null {
  if (km == null || !Number.isFinite(km)) return null;
  return Math.round(km * 10) / 10;
}

// ─── X9: who can answer the chilled-food question for a site (SPEC §7.6.1) ───

export interface ChilledFoodAnswerContext {
  /** The caller's role in each organisation they belong to. */
  orgRoles: Map<number, OrgRole>;
  /** The caller's role at each site they have access to. */
  siteRoles: Map<number, SiteRole>;
}

export interface ChilledFoodSite {
  id: number;
  organisationId: number;
  orgType: OrgType;
}

/**
 * X9 / SPEC §7.6.1: a charity org SUPER_ADMIN or ORG_ADMIN can answer for every
 * site of their charity; a SITE_ADMIN can answer for that site only. Staff,
 * drivers, plain org members, hosts and farmers cannot.
 */
export function canAnswerChilledFood(ctx: ChilledFoodAnswerContext, site: ChilledFoodSite): boolean {
  if (!isCharityOrgType(site.orgType)) return false;
  const orgRole = ctx.orgRoles.get(site.organisationId);
  if (orgRole === OrgRole.SUPER_ADMIN || orgRole === OrgRole.ORG_ADMIN) return true;
  return ctx.siteRoles.get(site.id) === SiteRole.SITE_ADMIN;
}

type Db = Pick<Prisma.TransactionClient, 'orgMemeberShip' | 'siteAccess'>;

/** Reads the memberships `canAnswerChilledFood` needs. Two small indexed queries. */
export async function loadChilledFoodAnswerContext(
  db: Db,
  userId: number,
): Promise<ChilledFoodAnswerContext> {
  const [memberships, accesses] = await Promise.all([
    db.orgMemeberShip.findMany({ where: { userId }, select: { organisationId: true, orgRole: true } }),
    db.siteAccess.findMany({ where: { userId }, select: { siteId: true, siteRole: true } }),
  ]);
  return {
    orgRoles: new Map(memberships.map((m) => [m.organisationId, m.orgRole])),
    siteRoles: new Map(accesses.map((a) => [a.siteId, a.siteRole])),
  };
}

import { ConsolidatedInvitationStatus, Prisma } from '@prisma/client';

/**
 * X3 (docs/preferred-charities/SPEC.md §4): a charity organisation that
 * declined or withdrew from a consolidated collection never sees its listing
 * again: not in nearby lists, listing detail, new-listing alerts, or claims.
 *
 * Expressed once here, next to the Connections exclusivity rules, so every
 * discovery path composes the same definition.
 */

/** Invitation statuses that make an organisation a decliner. */
export const DECLINER_INVITATION_STATUSES: ConsolidatedInvitationStatus[] = [
  ConsolidatedInvitationStatus.DECLINED,
  ConsolidatedInvitationStatus.WITHDRAWN,
];

/**
 * Raw SQL: true when the listing is NOT hidden from the viewer. `alias` is the
 * food_listings alias in the caller's query. A viewer with no organisation
 * never declined anything.
 */
export function declinerVisibleSql(alias: string, viewerOrgId: number | null | undefined): Prisma.Sql {
  if (viewerOrgId == null) return Prisma.sql`TRUE`;
  return Prisma.sql`NOT EXISTS (
    SELECT 1
    FROM consolidated_charity_invitations pci
    JOIN consolidated_collections pcc ON pcc.id = pci."collectionId"
    WHERE pcc."masterListingId" = ${Prisma.raw(`"${alias.replace(/"/g, '')}"`)}.id
      AND pci."charityOrgId" = ${viewerOrgId}
      AND pci.status IN ('DECLINED', 'WITHDRAWN')
  )`;
}

/** The Prisma `where` for invitations that hide `listingId` from `orgId`. */
export function declinerInvitationWhere(
  listingId: number,
  orgId: number,
): Prisma.ConsolidatedCharityInvitationWhereInput {
  return {
    charityOrgId: orgId,
    status: { in: DECLINER_INVITATION_STATUSES },
    collection: { masterListingId: listingId },
  };
}

type InvitationReader = Pick<Prisma.TransactionClient, 'consolidatedCharityInvitation'>;

/** Whether `orgId` declined or withdrew from the collection behind this listing. */
export async function isDeclinerOf(
  db: InvitationReader,
  listingId: number,
  orgId: number | null | undefined,
): Promise<boolean> {
  if (orgId == null) return false;
  const hit = await db.consolidatedCharityInvitation.findFirst({
    where: declinerInvitationWhere(listingId, orgId),
    select: { id: true },
  });
  return hit !== null;
}

/** Every organisation hidden from this listing (for the new-listing alert). */
export async function declinerOrgIds(db: InvitationReader, listingId: number): Promise<Set<number>> {
  const rows = await db.consolidatedCharityInvitation.findMany({
    where: { status: { in: DECLINER_INVITATION_STATUSES }, collection: { masterListingId: listingId } },
    select: { charityOrgId: true },
  });
  return new Set(rows.map((r) => r.charityOrgId));
}

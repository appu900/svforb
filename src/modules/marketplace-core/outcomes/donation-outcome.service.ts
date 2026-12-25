import { Injectable, Logger } from '@nestjs/common';
import { ClaimStatus, ModuleKey, OutcomePathway, Prisma, WeightBasis } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { OUTCOME_SOURCE, OutcomeService } from './outcome.service';

/** How many collected claims one repair sweep looks at. */
export const DONATION_OUTCOME_SWEEP_BATCH = 100;

/**
 * R-CON-02/03: a Savers donation counts as DONATED only when a charity collects it. Called by ClaimsService after a
 * claim is marked COLLECTED (beside the Make Food Count hook), and by an hourly repair sweep for the other ways a
 * claim becomes COLLECTED (driver pickups, the claims-list heal). Observes collection: it logs and never throws.
 *
 * One outcome per collected claim: weight = the claim's kg (MEASURED), recipient = the charity, units = the claim's
 * share of the donated units by kg, counted cumulatively so the shares add up to the donated units once every kg is
 * collected (the remainder goes to the claim that completes it).
 */
@Injectable()
export class DonationOutcomeService {
  private readonly logger = new Logger(DonationOutcomeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outcomes: OutcomeService,
  ) {}

  async onClaimCollected(claimId: number): Promise<void> {
    try {
      await this.record(claimId);
    } catch (err) {
      this.logger.error(`Savers donation outcome failed for claim ${claimId}: ${(err as Error).message}`);
    }
  }

  /** Collected claims on Savers donations that have no outcome yet. Returns how many were recorded. */
  async sweep(limit = DONATION_OUTCOME_SWEEP_BATCH): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ id: number }[]>`
      SELECT c."id" FROM (
        SELECT "foodListingId" FROM "savers_connect_links"
        UNION ALL
        SELECT "foodListingId" FROM "sell_more_leftovers" WHERE "foodListingId" IS NOT NULL
      ) l
      JOIN "food_claims" c ON c."listingId" = l."foodListingId"
      WHERE c."status" = 'COLLECTED'::"ClaimStatus"
        AND NOT EXISTS (
          SELECT 1 FROM "food_outcomes" o
          WHERE o."sourceType" = ${OUTCOME_SOURCE.CONNECT_CLAIM} AND o."sourceId" = c."id"::text
            AND o."pathway" = 'DONATED'::"OutcomePathway")
      ORDER BY c."collectedAt" ASC NULLS LAST, c."id" ASC
      LIMIT ${limit}`;
    let recorded = 0;
    for (const row of rows) {
      try {
        if (await this.record(row.id)) recorded += 1;
      } catch (err) {
        this.logger.error(`Savers donation outcome sweep failed for claim ${row.id}: ${(err as Error).message}`);
      }
    }
    return recorded;
  }

  /** Returns true when an outcome was written. */
  private async record(claimId: number): Promise<boolean> {
    const claim = await this.prisma.foodClaim.findUnique({
      where: { id: claimId },
      select: { id: true, listingId: true, status: true, claimantOrgId: true, collectedAt: true },
    });
    if (!claim || claim.status !== ClaimStatus.COLLECTED) return false;
    const exists = await this.prisma.saversConnectLink.findUnique({
      where: { foodListingId: claim.listingId },
      select: { id: true },
    });
    if (!exists) return this.recordSellMore(claim);

    return this.prisma.$transaction(async (tx) => {
      // Serialises the claims of one donation, so their cumulative unit shares never overlap.
      await tx.$queryRaw`SELECT "id" FROM "savers_connect_links" WHERE "id" = ${exists.id} FOR UPDATE`;
      const link = await tx.saversConnectLink.findUniqueOrThrow({
        where: { id: exists.id },
        include: { saversListing: { select: { id: true, siteId: true, organisationId: true } } },
      });
      const claims = await tx.foodClaim.findMany({
        where: { listingId: claim.listingId, status: ClaimStatus.COLLECTED },
        select: { id: true, claimItems: { select: { qtyKg: true } } },
      });
      const kgOf = (c: (typeof claims)[number]) => c.claimItems.reduce((sum, i) => sum + i.qtyKg, 0);
      const done = await tx.foodOutcome.findMany({
        where: {
          sourceType: OUTCOME_SOURCE.CONNECT_CLAIM,
          sourceId: { in: claims.map((c) => String(c.id)) },
          pathway: OutcomePathway.DONATED,
        },
        select: { sourceId: true, units: true },
      });
      if (done.some((o) => o.sourceId === String(claim.id))) return false;
      const recordedIds = new Set(done.map((o) => o.sourceId));
      const unitsSoFar = done.reduce((sum, o) => sum + o.units, 0);
      const thisKg = kgOf(claims.find((c) => c.id === claim.id)!);
      const kgSoFar = claims.filter((c) => recordedIds.has(String(c.id))).reduce((sum, c) => sum + kgOf(c), 0);
      const units = unitShare(link.units, Number(link.weightKg), kgSoFar + thisKg) - unitsSoFar;

      return this.outcomes.record(tx, {
        module: ModuleKey.SAVERS,
        pathway: OutcomePathway.DONATED,
        siteId: link.saversListing.siteId,
        organisationId: link.saversListing.organisationId,
        source: { type: OUTCOME_SOURCE.CONNECT_CLAIM, id: String(claim.id) },
        listingId: link.saversListing.id,
        units: Math.max(0, units),
        weightKg: new Prisma.Decimal(thisKg.toFixed(3)),
        weightBasis: WeightBasis.MEASURED,
        recipientOrganisationId: claim.claimantOrgId,
        occurredAt: claim.collectedAt ?? new Date(),
      });
    });
  }

  /** The same for Sell More leftovers donated through Connect (R-SM-LEFT-04/06): one outcome per collected claim. */
  private async recordSellMore(claim: { id: number; listingId: number; claimantOrgId: number; collectedAt: Date | null }): Promise<boolean> {
    const link = await this.prisma.sellMoreLeftover.findUnique({
      where: { foodListingId: claim.listingId },
      include: { listing: { select: { siteId: true, organisationId: true } } },
    });
    if (!link || !link.weightKg) return false;
    const weight = Number(link.weightKg);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "sell_more_leftovers" WHERE "id" = ${link.id} FOR UPDATE`;
      const claims = await tx.foodClaim.findMany({
        where: { listingId: claim.listingId, status: ClaimStatus.COLLECTED },
        select: { id: true, claimItems: { select: { qtyKg: true } } },
      });
      const done = await tx.foodOutcome.findMany({
        where: { sourceType: OUTCOME_SOURCE.CONNECT_CLAIM, sourceId: { in: claims.map((c) => String(c.id)) }, pathway: OutcomePathway.DONATED },
        select: { sourceId: true, units: true },
      });
      if (done.some((o) => o.sourceId === String(claim.id))) return false;
      const kgOf = (c?: (typeof claims)[number]) => (c?.claimItems ?? []).reduce((sum, i) => sum + i.qtyKg, 0);
      const thisKg = kgOf(claims.find((c) => c.id === claim.id));
      const kgSoFar = claims.filter((c) => done.some((o) => o.sourceId === String(c.id))).reduce((sum, c) => sum + kgOf(c), 0);
      const units = unitShare(link.units, weight, kgSoFar + thisKg) - done.reduce((sum, o) => sum + o.units, 0);
      return this.outcomes.record(tx, {
        module: ModuleKey.SELL_MORE,
        pathway: OutcomePathway.DONATED,
        siteId: link.listing.siteId,
        organisationId: link.listing.organisationId,
        source: { type: OUTCOME_SOURCE.CONNECT_CLAIM, id: String(claim.id) },
        listingId: null,
        units: Math.max(0, units),
        weightKg: new Prisma.Decimal(thisKg.toFixed(3)),
        weightBasis: WeightBasis.MEASURED,
        recipientOrganisationId: claim.claimantOrgId,
        occurredAt: claim.collectedAt ?? new Date(),
      });
    });
  }
}

/**
 * Units donated so far once `collectedKg` of the donation's `totalKg` has been collected: rounded down until every
 * kg is collected, then all of them (a small tolerance absorbs float kg sums).
 */
export function unitShare(totalUnits: number, totalKg: number, collectedKg: number): number {
  if (totalKg <= 0 || collectedKg >= totalKg - 0.0005) return totalUnits;
  return Math.min(totalUnits, Math.floor((totalUnits * collectedKg) / totalKg));
}

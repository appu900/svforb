import { Injectable, Logger } from '@nestjs/common';
import { ClaimStatus, FoodRecordEventType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';

/**
 * Records what a claim did to the food a kitchen recorded.
 *
 * Called after the claim has already been committed, and every failure is
 * logged rather than thrown: Make Food Count observes collection, it must
 * never be able to break it.
 */
@Injectable()
export class MfcClaimHookService {
  private readonly logger = new Logger(MfcClaimHookService.name);

  async onClaimResolved(
    prisma: PrismaService, claimId: number, status: ClaimStatus,
  ): Promise<void> {
    if (status !== ClaimStatus.COLLECTED && status !== ClaimStatus.CANCELLED) return;

    try {
      // Only claims on items that came from a food record are of interest.
      const items = await prisma.claimItem.findMany({
        where: { claimId, foodItem: { foodRecordLink: { isNot: null } } },
        select: {
          qtyKg: true,
          foodItem: {
            select: {
              foodRecordLink: { select: { recordId: true, lineId: true } },
            },
          },
        },
      });
      if (!items.length) return;

      const type = status === ClaimStatus.COLLECTED
        ? FoodRecordEventType.CLAIM_COLLECTED
        : FoodRecordEventType.CLAIM_CANCELLED;

      await prisma.foodRecordEvent.createMany({
        data: items
          .filter((i) => i.foodItem.foodRecordLink)
          .map((i) => ({
            recordId: i.foodItem.foodRecordLink!.recordId,
            lineId: i.foodItem.foodRecordLink!.lineId,
            // No actor: the system observed this, nobody typed it.
            actorUserId: null,
            type,
            after: { claimId, qtyKg: i.qtyKg, status } as Prisma.InputJsonValue,
          })),
      });
    } catch (err) {
      this.logger.error(
        `Food record hook failed for claim ${claimId} (${status}): ${(err as Error).message}`,
      );
    }
  }

  /**
   * Repair sweep (Savers S13 follow-up): ClaimsService calls the hook when a charity marks a claim collected, but a
   * claim can also become COLLECTED through driver pickups, Consolidated completion and the claims-list heal, which
   * do not call it. Records the missing CLAIM_COLLECTED events for claims collected in the last `days` days (at least
   * 10 minutes ago, so it never races the direct call). Idempotent: a record that already has the event for this
   * claim is skipped. Logs, never throws. Returns how many claims were repaired.
   */
  async sweepCollected(prisma: PrismaService, now: Date = new Date(), days = 14, limit = 200): Promise<number> {
    try {
      const since = new Date(now.getTime() - days * 86_400_000);
      const settled = new Date(now.getTime() - 10 * 60_000);
      const rows = await prisma.$queryRaw<{ id: number }[]>`
        SELECT DISTINCT c."id"
        FROM "food_claims" c
        JOIN "claim_items" ci ON ci."claimId" = c."id"
        JOIN "food_record_listing_links" k ON k."foodItemId" = ci."foodItemId"
        WHERE c."status" = 'COLLECTED'::"ClaimStatus"
          AND c."collectedAt" >= ${since} AND c."collectedAt" < ${settled}
          AND NOT EXISTS (
            SELECT 1 FROM "food_record_events" e
            WHERE e."recordId" = k."recordId"
              AND e."type" = 'CLAIM_COLLECTED'::"FoodRecordEventType"
              AND e."after"->>'claimId' = c."id"::text)
        ORDER BY c."id"
        LIMIT ${limit}`;
      for (const { id } of rows) await this.onClaimResolved(prisma, id, ClaimStatus.COLLECTED);
      if (rows.length) this.logger.log(`Food record hook sweep: ${rows.length} collected claim(s) recorded`);
      return rows.length;
    } catch (err) {
      this.logger.error(`Food record hook sweep failed: ${(err as Error).message}`);
      return 0;
    }
  }
}

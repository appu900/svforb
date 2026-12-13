import { ModuleKey, OutcomePathway, Prisma, SaversOrder, SaversOrderLine, WeightBasis } from '@prisma/client';
import { ORDER_LINE_SOURCE } from './collections.constants';

type Tx = Prisma.TransactionClient;

/**
 * R-MFC-01: one FoodOutcome per order line and final pathway (unique on source + pathway, so a retry cannot count
 * twice). Weight = net weight × quantity (ESTIMATED), else UNKNOWN; value = what the consumer paid for the line.
 */
export async function writeLineOutcomes(
  tx: Tx,
  order: Pick<SaversOrder, 'siteId' | 'organisationId'>,
  lines: SaversOrderLine[],
  pathway: OutcomePathway,
  occurredAt: Date,
): Promise<void> {
  for (const line of lines) {
    const weight = line.netWeightKg === null ? null : new Prisma.Decimal(line.netWeightKg).mul(line.quantity);
    await tx.foodOutcome.create({
      data: {
        module: ModuleKey.SAVERS,
        pathway,
        siteId: order.siteId,
        organisationId: order.organisationId,
        sourceType: ORDER_LINE_SOURCE,
        sourceId: line.publicId,
        rootListingId: await rootListingId(tx, line.listingId),
        units: line.quantity,
        weightKg: weight,
        weightBasis: weight === null ? WeightBasis.UNKNOWN : WeightBasis.ESTIMATED,
        valueMinor: line.unitPriceMinor * line.quantity,
        occurredAt,
      },
    });
  }
}

/** R-MFC-02: outcomes attach to the first listing of a relist chain. */
async function rootListingId(tx: Tx, listingId: number): Promise<number> {
  const rows = await tx.$queryRaw<{ id: number }[]>`
    WITH RECURSIVE chain AS (
      SELECT "id", "relistOfId", 0 AS depth FROM "savers_listings" WHERE "id" = ${listingId}
      UNION ALL
      SELECT l."id", l."relistOfId", c.depth + 1 FROM "savers_listings" l JOIN chain c ON l."id" = c."relistOfId" WHERE c.depth < 50
    )
    SELECT "id" FROM chain ORDER BY depth DESC LIMIT 1`;
  return rows[0]?.id ?? listingId;
}

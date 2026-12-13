import { ModuleKey, OutcomePathway, Prisma, SaversOrder, SaversOrderLine } from '@prisma/client';
import { estimatedWeight, recordOutcome } from '../../marketplace-core/outcomes/outcome.service';
import { ORDER_LINE_SOURCE } from './collections.constants';

type Tx = Prisma.TransactionClient;

/**
 * R-MFC-01: one FoodOutcome per order line and final pathway, through the outcome ledger (unique on source +
 * pathway, so a retry cannot count twice). Weight = net weight × quantity (ESTIMATED), else UNKNOWN; value = what
 * the consumer paid for the line. Attached to the relist chain's root (R-MFC-02).
 */
export async function writeLineOutcomes(
  tx: Tx,
  order: Pick<SaversOrder, 'siteId' | 'organisationId'>,
  lines: SaversOrderLine[],
  pathway: OutcomePathway,
  occurredAt: Date,
): Promise<void> {
  for (const line of lines) {
    await recordOutcome(tx, {
      module: ModuleKey.SAVERS,
      pathway,
      siteId: order.siteId,
      organisationId: order.organisationId,
      source: { type: ORDER_LINE_SOURCE, id: line.publicId },
      listingId: line.listingId,
      units: line.quantity,
      weightKg: estimatedWeight(line.netWeightKg, line.quantity),
      valueMinor: line.unitPriceMinor * line.quantity,
      occurredAt,
    });
  }
}

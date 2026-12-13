import { Injectable } from '@nestjs/common';
import { ModuleKey, OutcomePathway, Prisma, WeightBasis } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** FoodOutcome.sourceType values: with sourceId, the unit of "counted once" (R-MFC-01). */
export const OUTCOME_SOURCE = {
  /** S8: a collected or no-show order line; sourceId = the line's public id */
  ORDER_LINE: 'SAVERS_ORDER_LINE',
  /** S11 B16 "No Longer Available"; sourceId = the CLOSED ListingEvent id */
  LISTING_CLOSE: 'SAVERS_LISTING_CLOSE',
  /** S11 R-CON-02: a collected Connect claim on a Savers donation; sourceId = the FoodClaim id */
  CONNECT_CLAIM: 'CONNECT_CLAIM',
} as const;

export interface OutcomeInput {
  module: ModuleKey;
  pathway: OutcomePathway;
  siteId: number;
  organisationId: number;
  source: { type: string; id: string };
  /** The Savers listing the food was on; the outcome is attached to its chain's root (R-MFC-02). */
  listingId: number | null;
  units: number;
  weightKg: Prisma.Decimal | null;
  /** Defaults to ESTIMATED with a weight, UNKNOWN without. */
  weightBasis?: WeightBasis;
  valueMinor?: number | null;
  recipientOrganisationId?: number | null;
  occurredAt: Date;
}

/**
 * The food outcome ledger (foundation #6, SPEC §10.3). Every unit of Savers food is recorded once per final pathway:
 * unique on (sourceType, sourceId, pathway), and a second write for the same source is skipped, so retries and the
 * repair sweeps can never count twice. Relists attach outcomes to the chain's root listing, so the root's units
 * are counted once (R-LST-22, R-MFC-02).
 */
@Injectable()
export class OutcomeService {
  /** Returns false when this source already has an outcome for this pathway. */
  record(tx: Tx, input: OutcomeInput): Promise<boolean> {
    return recordOutcome(tx, input);
  }
}

/** {@link OutcomeService.record} for code that is not injected (S8 collection helpers). */
export async function recordOutcome(tx: Tx, input: OutcomeInput): Promise<boolean> {
  const rootListingId = input.listingId === null ? null : await rootOf(tx, input.listingId);
  const written = await tx.foodOutcome.createMany({
    data: [
      {
        module: input.module,
        pathway: input.pathway,
        siteId: input.siteId,
        organisationId: input.organisationId,
        sourceType: input.source.type,
        sourceId: input.source.id,
        rootListingId,
        units: input.units,
        weightKg: input.weightKg,
        weightBasis: input.weightBasis ?? (input.weightKg === null ? WeightBasis.UNKNOWN : WeightBasis.ESTIMATED),
        valueMinor: input.valueMinor ?? null,
        recipientOrganisationId: input.recipientOrganisationId ?? null,
        occurredAt: input.occurredAt,
      },
    ],
    skipDuplicates: true,
  });
  return written.count === 1;
}

/** Every listing stores its chain's root (itself when it is not a relist), set at create and at relist. */
async function rootOf(tx: Tx, listingId: number): Promise<number> {
  const row = await tx.saversListing.findUnique({ where: { id: listingId }, select: { rootListingId: true } });
  return row?.rootListingId ?? listingId;
}

/** Estimated weight: net weight per unit × units, or null when the net weight is not known. */
export function estimatedWeight(netWeightKg: Prisma.Decimal | null, units: number): Prisma.Decimal | null {
  return netWeightKg === null ? null : new Prisma.Decimal(netWeightKg).mul(units);
}

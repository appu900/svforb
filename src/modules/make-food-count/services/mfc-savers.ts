import { OutcomePathway } from '@prisma/client';
import type { OutcomeTotalsRow } from '../../marketplace-core/outcomes/outcome-insights.query';

/**
 * The `savers` block of GET /mfc/insights (Savers S11b, R-MFC-03): what happened to Savers food, beside, never inside,
 * the Make Food Count totals (Savers food is not recorded in MFC, and sold is not loss).
 *
 * - foodSavedKg = sold (to consumers, and to businesses later) + donated (collected by a charity).
 * - discardedKg is the only waste; withdrawnToRetailKg and otherKg are shown as they are.
 * - No-show is commercial, not food: units only.
 * - kg counts only outcomes with a known weight; the rest is in unknownWeightUnits, never guessed.
 */
export interface MfcSaversBlock {
  foodSavedKg: number;
  soldToCustomersKg: number;
  donatedKg: number;
  discardedKg: number;
  withdrawnToRetailKg: number;
  otherKg: number;
  noShowUnits: number;
  unknownWeightUnits: number;
  /** The figures include estimates (net weight × units); donations are measured. */
  weightBasis: 'ESTIMATED';
  byPathway: { pathway: OutcomePathway; units: number; kg: number }[];
  /** kg = food saved at the site */
  bySite: { siteId: number; siteName: string; kg: number }[];
}

const SAVED: readonly OutcomePathway[] = [
  OutcomePathway.SOLD_TO_CONSUMER,
  OutcomePathway.SOLD_TO_BUSINESS,
  OutcomePathway.DONATED,
];

/** Half up to 2 decimals; weights are stored to 3, so go through thousandths first (1.255 → 1.26, not 1.25). */
const round = (n: number) => Math.round(Math.round(n * 1000) / 10) / 100;

export function saversBlock(rows: OutcomeTotalsRow[], siteNames: Map<number, string>): MfcSaversBlock {
  const kgOf = (...pathways: OutcomePathway[]) =>
    round(rows.filter((r) => pathways.includes(r.pathway)).reduce((sum, r) => sum + r.kg, 0));

  const byPathway = new Map<OutcomePathway, { units: number; kg: number }>();
  const bySite = new Map<number, number>();
  for (const r of rows) {
    const p = byPathway.get(r.pathway) ?? { units: 0, kg: 0 };
    p.units += r.units;
    p.kg += r.kg;
    byPathway.set(r.pathway, p);
    if (SAVED.includes(r.pathway)) bySite.set(r.siteId, (bySite.get(r.siteId) ?? 0) + r.kg);
  }

  return {
    foodSavedKg: kgOf(...SAVED),
    soldToCustomersKg: kgOf(OutcomePathway.SOLD_TO_CONSUMER),
    donatedKg: kgOf(OutcomePathway.DONATED),
    discardedKg: kgOf(OutcomePathway.DISCARDED),
    withdrawnToRetailKg: kgOf(OutcomePathway.WITHDRAWN_TO_RETAIL),
    otherKg: kgOf(OutcomePathway.OTHER_UNCONFIRMED),
    noShowUnits: rows.filter((r) => r.pathway === OutcomePathway.NO_SHOW).reduce((sum, r) => sum + r.units, 0),
    // No-show food is not counted as food at all, so its weight is never "unknown" food.
    unknownWeightUnits: rows
      .filter((r) => r.pathway !== OutcomePathway.NO_SHOW)
      .reduce((sum, r) => sum + r.unknownWeightUnits, 0),
    weightBasis: 'ESTIMATED',
    byPathway: [...byPathway.entries()]
      .map(([pathway, t]) => ({ pathway, units: t.units, kg: pathway === OutcomePathway.NO_SHOW ? 0 : round(t.kg) }))
      .sort((a, b) => b.kg - a.kg || b.units - a.units || a.pathway.localeCompare(b.pathway)),
    bySite: [...bySite.entries()]
      .map(([siteId, kg]) => ({ siteId, siteName: siteNames.get(siteId) ?? `Site ${siteId}`, kg: round(kg) }))
      .sort((a, b) => b.kg - a.kg || a.siteId - b.siteId),
  };
}

/** An organisation that activated Savers but has nothing in range. */
export function emptySaversBlock(): MfcSaversBlock {
  return saversBlock([], new Map());
}

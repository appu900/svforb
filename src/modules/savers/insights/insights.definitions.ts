/**
 * Savers reporting definitions (SPEC §12, R-RPT-01..14), word for word, so the app, the portal, india-web and every
 * CSV show the same meaning. Every insight in `insights.query.ts` implements exactly one of these.
 */
export const INSIGHT_DEFINITIONS = {
  listedUnits:
    'Listed units = Σ quantityTotal of root listings in the cohort (relists not double counted). Cohort = listings whose collectionStart (site local date) is in the period.',
  soldUnits:
    'Sold units = Σ quantity of order lines on PAID-or-later orders, excluding fully refunded and consumer/business/admin-cancelled orders. Sold ≠ collected.',
  collectedUnits:
    'Collected units = lines of COLLECTED orders. Collection rate = collected orders / (collected + no-show) orders. Cancellations shown separately.',
  sellThroughPct: 'Sell-through = sold / listed for the same cohort.',
  salesMinor: 'Gross sales = Σ gross of sold orders − refunds.',
  retailValueSoldMinor: 'Retail value sold = Σ reference value × qty.',
  netEarningsMinor: 'Net earnings = Σ businessShare after adjustments, for orders whose final outcome is in the period.',
  uniqueBuyers:
    'Unique buyers = distinct purchaser consumerRef with a sold order at the business in the period. First-time vs repeat: classify each buyer by whether they had a prior completed (collected) Savers order at that business before their first qualifying order in the period (mutually exclusive). Gift recipients are not buyers.',
  foodSavedKg:
    'Food saved (kg) = Σ weight of collected lines with known weight (+ donated after, shown separately). Measured vs estimated flagged. No-shows excluded.',
  views: 'Day-of-week / collection-window views use the same cohort and totals as the summary.',
  privacy: 'All customer insights are aggregates; no PII. Minimum cohort 5 for any breakdown shown on web exports of customer data.',
  timezone: "Dates are bucketed in the site's timezone; consolidated views use the org's primary timezone.",
  structure:
    'Every Savers report for an enterprise org can be filtered by groupId, clusterId or territoryId. Listings and orders store the site group/cluster/territory at creation, so moving a site later never changes past reports.',
} as const;

/** R-RPT-10: the smallest group of customers a web export may break down. */
export const MIN_CUSTOMER_COHORT = 5;

/** Longest period one query may cover (days, inclusive). Keeps every report bounded; a year plus a leap day. */
export const MAX_PERIOD_DAYS = 366;

/** Whole percent, half up; 0 when there is nothing to divide by. */
export function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.floor((part * 100) / whole + 0.5);
}

/** One decimal place, half up; 0 when there is nothing to divide by. */
export function ratio1(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.floor((part * 10) / whole + 0.5) / 10;
}

/** Integer division, half up (money averages); 0 when there is nothing to divide by. */
export function divRound(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.floor(part / whole + 0.5);
}

/** Kilograms to 3 decimals (the weight columns' precision), without float noise. */
export function kg3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

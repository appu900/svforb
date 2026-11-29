import { BillingCycle, BillingModule, PlanScope } from '@prisma/client';

/**
 * When the change takes effect: UPGRADE = now, DOWNGRADE = at the period end.
 * (A same-price SWITCH is "now" too, with nothing to charge.)
 */
export type ChangeDirection = 'UPGRADE' | 'DOWNGRADE';

/**
 * What the change means to the customer. A SWITCH (Make Food Count ↔ Saveful
 * Connect, or another plan at the same price) is neither a step up nor down, so
 * it is worded differently: at the same price it applies now with nothing to
 * charge; to a cheaper plan it waits for the period end.
 */
export type ChangeKind = 'UPGRADE' | 'DOWNGRADE' | 'SWITCH';

export type PlanChange = { direction: ChangeDirection; kind: ChangeKind };

type ComparablePlan = {
  id: number;
  module: BillingModule;
  scope: PlanScope;
};

/** COMPLETE holds both modules, so it outranks either one alone. */
const MODULE_RANK: Record<BillingModule, number> = {
  [BillingModule.MFC]: 1,
  [BillingModule.CONNECT]: 1,
  [BillingModule.COMPLETE]: 2,
};

/**
 * Decides how a plan change is billed. Shared by preview and apply so the
 * confirmation dialog always describes what will actually happen.
 *
 * Within one scope the module decides first:
 *   - gaining a module (→ COMPLETE) is an immediate upgrade; on the same cycle
 *     only the prorated difference is charged and the renewal date stays
 *   - losing one (COMPLETE →) waits for the period end
 *   - MFC ↔ CONNECT at the same price switches now, with nothing charged
 * Same module (e.g. legacy Single Site + → Saveful Connect), or a move between
 * single and multi site, falls back to the monthly list price, then the cycle;
 * two plans at the same price and cycle switch now too.
 *
 * Returns null when nothing would change.
 */
export function resolvePlanChange(params: {
  currentPlan: ComparablePlan;
  newPlan: ComparablePlan;
  currentCycle: BillingCycle;
  newCycle: BillingCycle;
  /** Monthly list price in the org's currency. */
  tierAmount: (plan: ComparablePlan) => number;
}): PlanChange | null {
  const { currentPlan, newPlan, currentCycle, newCycle, tierAmount } = params;

  if (currentPlan.scope === newPlan.scope && currentPlan.module !== newPlan.module) {
    const rankDelta = MODULE_RANK[newPlan.module] - MODULE_RANK[currentPlan.module];
    if (rankDelta > 0) return { direction: 'UPGRADE', kind: 'UPGRADE' };
    if (rankDelta < 0) return { direction: 'DOWNGRADE', kind: 'DOWNGRADE' };

    // MFC ↔ CONNECT: a pricier module is charged the difference now, a cheaper
    // one waits for the period end, and the same price swaps today for nothing.
    const priceDelta = tierAmount(newPlan) - tierAmount(currentPlan);
    if (priceDelta > 0) return { direction: 'UPGRADE', kind: 'UPGRADE' };
    if (priceDelta < 0) return { direction: 'DOWNGRADE', kind: 'SWITCH' };
    if (currentCycle === newCycle) return { direction: 'UPGRADE', kind: 'SWITCH' };
    return newCycle === BillingCycle.ANNUAL
      ? { direction: 'UPGRADE', kind: 'UPGRADE' }
      : { direction: 'DOWNGRADE', kind: 'DOWNGRADE' };
  }

  const tierDelta = tierAmount(newPlan) - tierAmount(currentPlan);
  if (tierDelta > 0) return { direction: 'UPGRADE', kind: 'UPGRADE' };
  if (tierDelta < 0) return { direction: 'DOWNGRADE', kind: 'DOWNGRADE' };

  // Same tier price: only the cycle can differ. Annual prepays, so it applies now.
  if (currentPlan.id === newPlan.id && currentCycle === newCycle) return null;
  if (currentCycle === newCycle) {
    // Two different plans at the same price and module (legacy Single Site →
    // Saveful Connect): swap today, nothing charged, renewal date unchanged.
    return { direction: 'UPGRADE', kind: 'SWITCH' };
  }
  return newCycle === BillingCycle.ANNUAL
    ? { direction: 'UPGRADE', kind: 'UPGRADE' }
    : { direction: 'DOWNGRADE', kind: 'DOWNGRADE' };
}

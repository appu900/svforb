import { BadRequestException } from '@nestjs/common';
import { BillingModule, OrgType, PlanScope, SubscriptionStatus } from '@prisma/client';
import { ModuleRequestService } from './services/module-request.service';
import { SubscriptionAccessService } from './services/subscription-access.service';
import { ALL_MODULES, BILLING_ERROR, expandModules, isPlanModule, PLAN_MODULES } from './subscription.constants';

/**
 * S2 regression: adding SAVERS / SELL_MORE to the module registry must not change plan gating.
 * An org on a Connect single plan sees exactly what it saw before S2.
 */
describe('S2 regression: plan gating unchanged by the module registry', () => {
  const connectSingle = {
    status: SubscriptionStatus.ACTIVE,
    billingCycle: 'MONTHLY',
    quantity: 1,
    trialEndsAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pendingPlanId: null,
    pendingPlan: null,
    pendingBillingCycle: null,
    pendingChangeEffectiveAt: null,
    plan: {
      id: 1,
      name: 'CONNECT_SINGLE',
      displayName: 'Saveful Connect',
      module: BillingModule.CONNECT,
      scope: PlanScope.SINGLE,
      maxSites: 1,
      maxUserPerSite: null,
      planFeatures: [],
    },
  };
  const access = new SubscriptionAccessService({
    orgSubscription: { findUnique: jest.fn().mockResolvedValue(connectSingle) },
    organisation: { findUnique: jest.fn().mockResolvedValue({ freeTrialUsedAt: null }) },
  } as never);
  const business = { sub: 1, orgId: 10, orgType: OrgType.BUSINESS_SINGLE } as never;
  const charity = { sub: 2, orgId: 20, orgType: OrgType.CHARITY_SINGLE } as never;

  it('plan modules are still only MFC and CONNECT; the registry knows all four', () => {
    expect(PLAN_MODULES).toEqual(['MFC', 'CONNECT']);
    expect(ALL_MODULES).toEqual(['MFC', 'CONNECT', 'SAVERS', 'SELL_MORE']);
    expect(isPlanModule('SAVERS')).toBe(false);
    expect(isPlanModule('SELL_MORE')).toBe(false);
    expect(expandModules(BillingModule.COMPLETE)).toEqual(['MFC', 'CONNECT']);
  });

  it('a CONNECT_SINGLE org is entitled to exactly CONNECT', async () => {
    const ent = await access.getEntitlements(business);
    expect(ent.entitled).toBe(true);
    expect(ent.modules).toEqual(['CONNECT']);
    await expect(access.assertModule(business, 'CONNECT')).resolves.toBeDefined();
    await expect(access.assertModule(business, 'MFC')).rejects.toMatchObject({ status: 402, response: expect.objectContaining({ error: BILLING_ERROR.MODULE_REQUIRED, module: 'MFC' }) });
  });

  it('free-forever orgs still get exactly the two plan modules', async () => {
    expect((await access.getEntitlements(charity)).modules).toEqual(['MFC', 'CONNECT']);
  });

  it('"ask to add to plan" rejects SAVERS and SELL_MORE as unknown, before touching anything', async () => {
    const untouched = new Proxy({}, { get: () => { throw new Error('should not be used'); } });
    const svc = new ModuleRequestService(
      untouched as never,
      untouched as never,
      untouched as never,
      untouched as never,
      untouched as never,
      untouched as never,
    );
    for (const m of ['SAVERS', 'SELL_MORE', 'NOPE']) {
      await expect(svc.request(business, m)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

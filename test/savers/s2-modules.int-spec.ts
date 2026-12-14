import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditArea, BillingModule, ModuleKey, OrgType, PlanScope, PrismaClient, SubscriptionStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PRODUCT_MODULE_DEFS, seedSavers } from '../../prisma/seed-savers';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { ModuleAccessService } from '../../src/modules/marketplace-core/modules/module-access.service';
import {
  MODULE_AUDIT_ACTION,
  ModuleSwitchActor,
  ModuleSwitchService,
  SaversSwitchedOffHandler,
} from '../../src/modules/marketplace-core/modules/module-switch.service';
import { SubscriptionAccessService } from '../../src/modules/subscriptions/services/subscription-access.service';
import { createOrganisation, createSite, createTestPrisma, createUser, truncateSavers, truncateTables } from '../utils/db';

const { MFC, CONNECT, SAVERS, SELL_MORE } = ModuleKey;

describe('S2 module registry and switches (local test DB)', () => {
  let prisma: PrismaClient;
  let access: ModuleAccessService;
  let switches: ModuleSwitchService;
  let hook: jest.Mock;
  let actor: ModuleSwitchActor;

  async function subscribe(organisationId: number, module: BillingModule, status: SubscriptionStatus = SubscriptionStatus.ACTIVE) {
    const plan = await prisma.subscriptionPlan.create({
      data: { name: `test-${module}-${randomUUID().slice(0, 8)}`, displayName: `Test ${module}`, module, scope: PlanScope.SINGLE },
    });
    await prisma.orgSubscription.create({ data: { organisationId, planId: plan.id, status } });
  }

  beforeAll(() => {
    prisma = createTestPrisma();
    const svc = prisma as unknown as PrismaService;
    access = new ModuleAccessService(svc, new SubscriptionAccessService(svc));
    switches = new ModuleSwitchService(svc);
    hook = jest.fn().mockResolvedValue(undefined);
    const handler: SaversSwitchedOffHandler = { onSaversSwitchedOff: hook };
    switches.registerSaversSwitchedOffHandler(handler);
  });

  beforeEach(async () => {
    hook.mockClear();
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    const user = await createUser(prisma);
    actor = { userId: user.id, name: 'Pat Admin', email: user.email, ipAddress: '127.0.0.1' };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('registry', () => {
    it('has the four modules from the migration; seeding again changes nothing', async () => {
      await seedSavers(prisma);
      const defs = await prisma.productModuleDef.findMany();
      expect(defs).toHaveLength(4);
      expect(defs.map((d) => [d.key, d.scope, d.billingKind, d.isActive])).toEqual(
        expect.arrayContaining(PRODUCT_MODULE_DEFS.map((d) => [d.key, d.scope, d.billingKind, true])),
      );
    });
  });

  describe('isEffective', () => {
    it('regression: CONNECT_SINGLE org without switch rows keeps Connect, not MFC; Savers is off', async () => {
      const org = await createOrganisation(prisma);
      const site = await createSite(prisma, org.id);
      await subscribe(org.id, BillingModule.CONNECT);
      expect(await access.isEffective(site.id, CONNECT)).toBe(true);
      expect(await access.isEffective(site.id, MFC)).toBe(false);
      expect(await access.isEffective(site.id, SAVERS)).toBe(false);
      expect(await access.isEffective(site.id, SELL_MORE)).toBe(false);
    });

    it('lapsed plan turns plan modules off even with switches on', async () => {
      const org = await createOrganisation(prisma);
      const site = await createSite(prisma, org.id);
      await subscribe(org.id, BillingModule.COMPLETE, SubscriptionStatus.PAST_DUE);
      await switches.apply(org.id, { org: { MFC: true, CONNECT: true } }, actor);
      expect(await access.isEffective(site.id, MFC)).toBe(false);
      expect(await access.isEffective(site.id, CONNECT)).toBe(false);
    });

    it('org switch on + site not off → on; site off → off; org off → off everywhere', async () => {
      const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI });
      const [a, b] = [await createSite(prisma, org.id), await createSite(prisma, org.id)];
      await subscribe(org.id, BillingModule.COMPLETE);

      await switches.apply(org.id, { org: { SAVERS: true }, sites: [{ siteId: b.id, module: CONNECT, enabled: false }] }, actor);
      expect(await access.isEffective(a.id, SAVERS)).toBe(true);
      expect(await access.isEffective(b.id, SAVERS)).toBe(true);
      expect(await access.isEffective(a.id, CONNECT)).toBe(true);
      expect(await access.isEffective(b.id, CONNECT)).toBe(false);
      expect(await access.isEffective(b.id, MFC)).toBe(true);

      await switches.apply(org.id, { org: { MFC: false } }, actor);
      expect(await access.isEffective(a.id, MFC)).toBe(false);
      expect(await access.isEffective(b.id, MFC)).toBe(false);
    });

    it('Savers needs no plan; free-forever orgs follow switches only', async () => {
      const charity = await createOrganisation(prisma, { organizationType: OrgType.CHARITY_SINGLE });
      const site = await createSite(prisma, charity.id);
      expect(await access.isEffective(site.id, MFC)).toBe(true);
      await switches.apply(charity.id, { org: { SAVERS: true } }, actor);
      expect(await access.isEffective(site.id, SAVERS)).toBe(true);
    });

    it('ORG-scope module ignores site rows; inactive def and unknown site are off', async () => {
      const org = await createOrganisation(prisma);
      const site = await createSite(prisma, org.id);
      await switches.apply(org.id, { org: { SELL_MORE: true, SAVERS: true } }, actor);
      await prisma.siteModule.create({ data: { siteId: site.id, module: SELL_MORE, enabled: false } });
      expect(await access.isEffective(site.id, SELL_MORE)).toBe(true);

      await prisma.productModuleDef.update({ where: { key: SAVERS }, data: { isActive: false } });
      try {
        expect(await access.isEffective(site.id, SAVERS)).toBe(false);
      } finally {
        await prisma.productModuleDef.update({ where: { key: SAVERS }, data: { isActive: true } });
      }
      expect(await access.isEffective(999999, SAVERS)).toBe(false);
    });
  });

  describe('orgState', () => {
    it('matches isEffective for every site and module', async () => {
      const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI });
      const [a, b] = [await createSite(prisma, org.id), await createSite(prisma, org.id)];
      await subscribe(org.id, BillingModule.CONNECT);
      await switches.apply(
        org.id,
        { org: { SAVERS: true, SELL_MORE: true }, sites: [{ siteId: b.id, module: SAVERS, enabled: false }] },
        actor,
      );
      const state = await access.orgState(org.id);
      expect(state.org).toEqual({ MFC: false, CONNECT: true, SAVERS: true, SELL_MORE: true });
      for (const site of state.sites) {
        for (const m of [MFC, CONNECT, SAVERS, SELL_MORE]) {
          expect(state.org[m] && site.modules[m]).toBe(await access.isEffective(site.siteId, m));
        }
      }
      expect((await access.orgState(org.id, [a.id])).sites.map((s) => s.siteId)).toEqual([a.id]);
    });
  });

  describe('ModuleSwitchService.apply', () => {
    it('ignores org keys sent as undefined (DTO fields)', async () => {
      const org = await createOrganisation(prisma);
      await createSite(prisma, org.id);
      const res = await switches.apply(org.id, { org: { SAVERS: true, MFC: undefined } as never }, actor);
      expect(res.applied.map((x) => x.module)).toEqual([SAVERS]);
    });

    it('writes one audit row per real change with who, when, before and after', async () => {
      const org = await createOrganisation(prisma);
      const site = await createSite(prisma, org.id, { name: 'Bondi Café' });
      const started = Date.now();

      const res = await switches.apply(
        org.id,
        { org: { SAVERS: true }, sites: [{ siteId: site.id, module: SAVERS, enabled: false }] },
        actor,
        ' trial pause ',
      );
      expect(res.applied).toEqual([
        { level: 'ORG', siteId: null, module: SAVERS, before: null, after: true },
        { level: 'SITE', siteId: site.id, module: SAVERS, before: null, after: false },
      ]);

      const rows = await prisma.auditLog.findMany({ where: { organisationId: org.id }, orderBy: { id: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        area: AuditArea.MODULES,
        action: MODULE_AUDIT_ACTION.ORG_SWITCHED,
        actorUserId: actor.userId,
        actorName: 'Pat Admin',
        actorEmail: actor.email,
        ipAddress: '127.0.0.1',
        entityType: 'Organisation',
        entityId: org.id,
        previousValue: { module: 'SAVERS', enabled: null },
        newValue: { module: 'SAVERS', enabled: true, reason: 'trial pause' },
      });
      expect(rows[1]).toMatchObject({
        action: MODULE_AUDIT_ACTION.SITE_SWITCHED,
        entityType: 'Site',
        entityId: site.id,
        entityLabel: 'Bondi Café',
        previousValue: { module: 'SAVERS', enabled: null },
        newValue: { module: 'SAVERS', enabled: false, reason: 'trial pause' },
      });
      expect(rows[1].summary).toContain('Bondi Café');
      expect(rows[0].createdAt.getTime()).toBeGreaterThanOrEqual(started - 1000);

      // Same values again: no new audit rows.
      const again = await switches.apply(org.id, { org: { SAVERS: true } }, actor);
      expect(again.applied).toEqual([]);
      expect(await prisma.auditLog.count({ where: { organisationId: org.id } })).toBe(2);
    });

    it('a site of another organisation is not found, and nothing is written', async () => {
      const mine = await createOrganisation(prisma);
      const theirs = await createOrganisation(prisma);
      const theirSite = await createSite(prisma, theirs.id);
      await expect(
        switches.apply(mine.id, { org: { SAVERS: true }, sites: [{ siteId: theirSite.id, module: SAVERS, enabled: false }] }, actor),
      ).rejects.toMatchObject({ status: 404, response: { code: 'SAVERS_FORBIDDEN_SITE' } });
      expect(await prisma.orgModule.count()).toBe(0);
      expect(await prisma.siteModule.count()).toBe(0);
      expect(await prisma.auditLog.count()).toBe(0);
    });

    it('unknown organisation → 404; ORG-scope module at site level → 400', async () => {
      await expect(switches.apply(999999, { org: { SAVERS: true } }, actor)).rejects.toBeInstanceOf(NotFoundException);
      const org = await createOrganisation(prisma);
      const site = await createSite(prisma, org.id);
      await expect(
        switches.apply(org.id, { sites: [{ siteId: site.id, module: SELL_MORE, enabled: true }] }, actor),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('calls the Savers-off hook with exactly the sites that lost Savers, inside the transaction', async () => {
      const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI });
      const [a, b, c] = [await createSite(prisma, org.id), await createSite(prisma, org.id), await createSite(prisma, org.id)];

      await switches.apply(org.id, { org: { SAVERS: true }, sites: [{ siteId: c.id, module: SAVERS, enabled: false }] }, actor);
      expect(hook).not.toHaveBeenCalled();

      const one = await switches.apply(org.id, { sites: [{ siteId: a.id, module: SAVERS, enabled: false }] }, actor, 'closing');
      expect(one.saversSwitchedOffSiteIds).toEqual([a.id]);
      expect(hook).toHaveBeenCalledTimes(1);
      expect(hook.mock.calls[0][1]).toEqual({ organisationId: org.id, siteIds: [a.id], actor, reason: 'closing', afterCommit: expect.any(Array) });

      hook.mockClear();
      const all = await switches.apply(org.id, { org: { SAVERS: false } }, actor);
      expect(all.saversSwitchedOffSiteIds).toEqual([b.id]); // a and c were already off
      expect(hook.mock.calls[0][1].siteIds).toEqual([b.id]);

      // MFC/CONNECT changes never call the Savers hook.
      hook.mockClear();
      await switches.apply(org.id, { org: { MFC: false } }, actor);
      expect(hook).not.toHaveBeenCalled();
    });

    it('a failing hook rolls the whole switch back', async () => {
      const org = await createOrganisation(prisma);
      await createSite(prisma, org.id);
      await switches.apply(org.id, { org: { SAVERS: true } }, actor);
      hook.mockRejectedValueOnce(new Error('pause failed'));
      await expect(switches.apply(org.id, { org: { SAVERS: false } }, actor)).rejects.toThrow('pause failed');
      const row = await prisma.orgModule.findUniqueOrThrow({
        where: { organisationId_module: { organisationId: org.id, module: SAVERS } },
      });
      expect(row.enabled).toBe(true);
      expect(await prisma.auditLog.count({ where: { organisationId: org.id } })).toBe(1);
    });
  });
});

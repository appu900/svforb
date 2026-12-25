import { AuditArea, BillingModel, BillingModule, ModuleKey, OrgRole, ModulePriceKey, PaymentStatus, PlanScope, SubscriptionStatus } from '@prisma/client';
import * as request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import { seedSavers } from '../../prisma/seed-savers';
import { StripeService } from '../../src/modules/billing/services/stripe.service';
import { StripeWebhookService } from '../../src/modules/billing/services/stripe-webhook.service';
import { BillingService } from '../../src/modules/billing/services/billing.service';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { ModuleAccessService } from '../../src/modules/marketplace-core/modules/module-access.service';
import { EmailQueueService } from '../../src/modules/notifications/queues/email.queue.service';
import { NotificationService } from '../../src/modules/notifications/services/notification.service';
import { ModuleBillingService, itemName, normaliseBillingCode } from '../../src/modules/savers/modules-admin/module-billing.service';
import { SubscriptionAccessService } from '../../src/modules/subscriptions/services/subscription-access.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { createSaversApp, EnterpriseRole, OrgType, PlatformRole, SaversTestApp, SiteRole } from './utils/savers-app';

/** 13 Dec 2026, 2pm Melbourne. Module billing starts 1 Jan 2027 (local midnight = 31 Dec 13:00Z, AEDT). */
const NOW = new Date('2026-12-13T03:00:00Z');
const JAN_1 = new Date('2026-12-31T13:00:00Z');
const FEB_1 = new Date('2027-01-31T13:00:00Z');
const JAN_2026 = new Date('2025-12-31T13:00:00Z');
const unix = (d: Date) => Math.floor(d.getTime() / 1000);

type Item = { id: string; quantity: number; metadata: Record<string, string>; price: { id: string; unit_amount: number; currency: string; product: string; recurring: { interval: string } } };
type Call = { kind: string; id?: string; params?: Record<string, unknown> };

/** Just enough of Stripe for module billing: one subscription, schedules, products, and an invoice log. */
class FakeStripe {
  calls: Call[] = [];
  /** Charges raised now (always_invoice): the item lines that changed. */
  immediateInvoices: { lines: { name: string; amount: number }[] }[] = [];
  products = new Map<string, { id: string; name: string }>();
  schedules = new Map<string, { id: string; status: string; phases: Record<string, unknown>[] }>();
  sub = {
    id: 'sub_mod_1',
    status: 'active',
    currency: 'aud',
    items: { data: [] as Item[] },
  };
  private n = 0;
  private next = (p: string) => `${p}_${++this.n}`;

  constructor(planStart: Date) {
    this.sub.items.data = [
      { id: 'si_plan', quantity: 8, metadata: {}, price: { id: 'price_plan', unit_amount: 14900, currency: 'aud', product: 'prod_plan', recurring: { interval: 'month' } } },
    ];
    this.planStart = unix(planStart);
  }
  planStart: number;

  writes = () => this.calls.filter((c) => !c.kind.endsWith('.retrieve'));

  subscriptions = {
    retrieve: async (id: string) => {
      this.calls.push({ kind: 'subscriptions.retrieve', id });
      return JSON.parse(JSON.stringify(this.sub));
    },
    update: async (id: string, params: { items?: Record<string, unknown>[]; proration_behavior?: string }) => {
      this.calls.push({ kind: 'subscriptions.update', id, params });
      const lines: { name: string; amount: number }[] = [];
      for (const it of params.items ?? []) {
        if (it.deleted) {
          this.sub.items.data = this.sub.items.data.filter((x) => x.id !== it.id);
          continue;
        }
        const item = this.toItem(it, it.id as string | undefined);
        const idx = this.sub.items.data.findIndex((x) => x.id === item.id);
        if (idx >= 0) this.sub.items.data[idx] = item;
        else this.sub.items.data.push(item);
        lines.push({ name: this.products.get(item.price.product)?.name ?? '?', amount: item.price.unit_amount });
      }
      if (this.sub.items.data.length === 0) throw new Error('A subscription must have at least one item');
      if (params.proration_behavior === 'always_invoice') {
        this.immediateInvoices.push({ lines });
        // Stripe prorates; the fake charges a fixed half month so the amount is visible.
        return { ...this.sub, latest_invoice: { id: this.next('in'), amount_due: Math.round(lines.reduce((a, l) => a + l.amount, 0) / 2) } };
      }
      return this.sub;
    },
  };

  subscriptionSchedules = {
    create: async (params: { from_subscription: string }) => {
      this.calls.push({ kind: 'subscriptionSchedules.create', params });
      const id = this.next('sub_sched');
      const s = {
        id,
        status: 'active',
        phases: [
          {
            start_date: this.planStart,
            end_date: this.planStart + 30 * 86400,
            items: this.sub.items.data.map((i) => ({ price: i.price.id, quantity: i.quantity })),
          },
        ],
      };
      this.schedules.set(id, s);
      return JSON.parse(JSON.stringify(s));
    },
    update: async (id: string, params: { phases: Record<string, unknown>[] }) => {
      this.calls.push({ kind: 'subscriptionSchedules.update', id, params });
      const s = this.schedules.get(id)!;
      s.phases = params.phases;
      return s;
    },
    retrieve: async (id: string) => {
      this.calls.push({ kind: 'subscriptionSchedules.retrieve', id });
      return JSON.parse(JSON.stringify(this.schedules.get(id)));
    },
    release: async (id: string) => {
      this.calls.push({ kind: 'subscriptionSchedules.release', id });
      const s = this.schedules.get(id);
      if (s) s.status = 'released';
      return s;
    },
  };

  productsApi = {
    create: async (params: { name: string }) => {
      this.calls.push({ kind: 'products.create', params });
      const p = { id: this.next('prod'), name: params.name };
      this.products.set(p.id, p);
      return p;
    },
    update: async (id: string, params: { name: string }) => {
      this.calls.push({ kind: 'products.update', id, params });
      this.products.get(id)!.name = params.name;
      return this.products.get(id);
    },
  };

  /** What Stripe does on the 1st: phase 2 items replace the plan; the renewal invoice lists every line. */
  startModulesPhase(scheduleId: string) {
    const phase = this.schedules.get(scheduleId)!.phases[1] as { items: Record<string, unknown>[] };
    this.sub.items.data = phase.items.map((it) => this.toItem(it, undefined));
    return this.renewalInvoice();
  }

  renewalInvoice() {
    const lines = this.sub.items.data.map((i) => ({ name: this.products.get(i.price.product)?.name ?? '?', amount: i.price.unit_amount * i.quantity }));
    return { lines, total: lines.reduce((s, l) => s + l.amount, 0) };
  }

  private toItem(it: Record<string, unknown>, id: string | undefined): Item {
    const pd = it.price_data as { currency: string; product: string; unit_amount: number; recurring: { interval: string } };
    return {
      id: id ?? this.next('si'),
      quantity: (it.quantity as number) ?? 1,
      metadata: (it.metadata as Record<string, string>) ?? {},
      price: { id: this.next('price'), unit_amount: pd.unit_amount, currency: pd.currency, product: pd.product, recurring: pd.recurring },
    };
  }

  asStripe(): Stripe {
    return { subscriptions: this.subscriptions, subscriptionSchedules: this.subscriptionSchedules, products: this.productsApi } as unknown as Stripe;
  }
}

describe('S16 module billing (local test DB, fake Stripe)', () => {
  let t: SaversTestApp;
  let stripe: FakeStripe;
  let orgId: number;
  let siteIds: number[];
  let superAdmin: string;
  let viewOnlyAdmin: string;
  let siteAdmin: string;
  let platformAdmin: string;
  let adminUserIds: number[];
  let pushes: { title: string; body: string; targetUserIds?: string[]; data?: Record<string, string> }[];
  let emails: { to: string; subject: string; text: string }[];
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await t.close();
  });

  /** The D06 enterprise: 8 sites (5 MFC+Connect, 2 MFC, 1 Connect); prices from 1 Jan 2027: $129 both, $79 single. */
  beforeEach(async () => {
    t.clock.at = NOW;
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, [
      'audit_logs',
      'org_subscriptions',
      'users',
      'organisations',
      'sites',
      'module_billing_products',
      'billing_payment_notices',
      'payments',
      'stripe_webhook_events',
    ]);
    await seedSavers(prisma);

    stripe = new FakeStripe(new Date('2026-12-05T00:00:00Z'));
    const svc = t.app.get(StripeService);
    jest.spyOn(svc, 'stripe', 'get').mockReturnValue(stripe.asStripe());
    jest.spyOn(svc, 'isConfigured', 'get').mockReturnValue(true);
    pushes = [];
    emails = [];
    jest.spyOn(t.app.get(NotificationService), 'send').mockImplementation(async (input) => {
      pushes.push(input as (typeof pushes)[number]);
      return { notificationId: 1, targetCount: 1, message: 'queued' } as never;
    });
    jest.spyOn(t.app.get(EmailQueueService), 'sendSaversNotification').mockImplementation(async (p) => {
      emails.push(p);
    });

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, timezone: 'Australia/Melbourne' });
    orgId = org.id;
    await prisma.orgSubscription.create({
      data: {
        organisationId: orgId,
        planId: plan.id,
        status: SubscriptionStatus.ACTIVE,
        stripeCustomerId: 'cus_mod_1',
        stripeSubscriptionId: stripe.sub.id,
        quantity: 8,
      },
    });

    siteIds = [];
    for (let i = 1; i <= 8; i++) siteIds.push((await createSite(prisma, orgId, { name: `Store ${i}` })).id);
    await prisma.site.update({ where: { id: siteIds[0] }, data: { billingCode: 'CC-4410' } });
    await prisma.site.update({ where: { id: siteIds[5] }, data: { billingCode: 'CC-4415' } });
    await prisma.siteModule.createMany({
      data: [
        { siteId: siteIds[5], module: ModuleKey.CONNECT, enabled: false },
        { siteId: siteIds[6], module: ModuleKey.CONNECT, enabled: false },
        { siteId: siteIds[7], module: ModuleKey.MFC, enabled: false },
      ],
    });
    const price = (priceKey: ModulePriceKey, amountMinor: number, effectiveFrom: Date) => ({
      organisationId: orgId,
      priceKey,
      amountMinor,
      effectiveFrom,
      reason: 'contract',
    });
    await prisma.modulePrice.createMany({
      data: [
        price(ModulePriceKey.MFC_CONNECT, 14700, JAN_2026),
        price(ModulePriceKey.MFC, 9900, JAN_2026),
        price(ModulePriceKey.CONNECT, 9900, JAN_2026),
        price(ModulePriceKey.MFC_CONNECT, 12900, JAN_1),
        price(ModulePriceKey.MFC, 7900, JAN_1),
        price(ModulePriceKey.CONNECT, 7900, JAN_1),
      ],
    });

    adminUserIds = [];
    const member = async (enterpriseRole: EnterpriseRole, siteRole?: SiteRole) => {
      const u = await createUser(prisma, { firstName: 'Alex', lastName: enterpriseRole });
      await prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId, enterpriseRole } });
      if (enterpriseRole === EnterpriseRole.SUPER_ADMIN) adminUserIds.push(u.id);
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_MULTI, enterpriseRole, siteRole });
    };
    superAdmin = await member(EnterpriseRole.SUPER_ADMIN);
    viewOnlyAdmin = await member(EnterpriseRole.ENTERPRISE_ADMIN);
    siteAdmin = await member(EnterpriseRole.SITE_ADMIN);
    const admin = await createUser(prisma, { platformRole: PlatformRole.PLATFORM_ADMIN, firstName: 'Sam', lastName: 'Saveful' });
    platformAdmin = t.token({ sub: admin.id, platformRole: PlatformRole.PLATFORM_ADMIN });
  });

  const optIn = (confirm: boolean, token = superAdmin) =>
    http().post('/api/v1/billing/modules/switch').set('Authorization', `Bearer ${token}`).send({ confirm });
  const putModules = (body: Record<string, unknown>) =>
    http().put('/api/v1/savers/modules').set('Authorization', `Bearer ${superAdmin}`).send(body);
  const scheduleId = async () => (await t.prisma.orgSubscription.findUniqueOrThrow({ where: { organisationId: orgId } })).stripeScheduleId!;

  /** Opt in on 13 Dec, then move the clock to the 15th of January after Stripe started the modules phase. */
  async function onModulesMidJanuary() {
    await optIn(true).expect(200);
    stripe.startModulesPhase(await scheduleId());
    t.clock.at = new Date('2027-01-15T01:00:00Z');
    await t.app.get(ModuleBillingService).reconcileAll(); // releases the opt-in schedule; no charge
    stripe.calls = [];
    stripe.immediateInvoices = [];
  }

  it('unit: invoice-line names and billing codes', () => {
    expect(itemName('Store 1', ModulePriceKey.MFC_CONNECT, 'CC-4410')).toBe('Store 1 · Make Food Count + Saveful Connect · CC-4410');
    expect(itemName('Store 2', ModulePriceKey.MFC, null)).toBe('Store 2 · Make Food Count');
    expect(normaliseBillingCode('  ')).toBeNull();
    expect(normaliseBillingCode(' AB-1 ')).toBe('AB-1');
    expect(() => normaliseBillingCode('x'.repeat(41))).toThrow();
    expect(() => normaliseBillingCode('a\nb')).toThrow();
  });

  describe('PLAN organisations are never touched', () => {
    it('switches, site sync and the reconcile job make no Stripe call and leave switches immediate', async () => {
      await putModules({ sites: [{ siteId: siteIds[0], module: 'MFC', enabled: false }] }).expect(200);
      const row = await t.prisma.siteModule.findUniqueOrThrow({ where: { siteId_module: { siteId: siteIds[0], module: ModuleKey.MFC } } });
      expect(row).toMatchObject({ enabled: false, offFrom: null });
      // Flat enterprise plan: quantity 1, so the existing plan sync has nothing to change either.
      await t.prisma.orgSubscription.update({ where: { organisationId: orgId }, data: { quantity: 1 } });
      stripe.sub.items.data[0].quantity = 1;
      await t.app.get(BillingService).syncSiteQuantity(orgId);
      await t.app.get(ModuleBillingService).reconcileAll();
      await t.app.get(ModuleBillingService).sweepSwitchOffs();
      expect(stripe.writes()).toEqual([]);
      const org = await t.prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
      expect(org.billingModel).toBe(BillingModel.PLAN);
    });
  });

  describe('T20: Sell More is never a subscription charge (SM0, R-SM-FEE-05)', () => {
    it('on and off: no Stripe item, no charge; the preview still shows the $99', async () => {
      await onModulesMidJanuary();
      const before = stripe.sub.items.data.map((i) => i.price.unit_amount);
      const on = await putModules({ org: { SELL_MORE: true } }).expect(200);
      expect(on.body.org.SELL_MORE).toBe(true);
      await putModules({ org: { SELL_MORE: false } }).expect(200);
      expect(stripe.immediateInvoices).toEqual([]);
      expect(stripe.sub.items.data.map((i) => i.price.unit_amount)).toEqual(before);
      expect([...stripe.products.values()].some((p) => p.name.includes('Sell More'))).toBe(false);
    });

    it('an item left from before SM0 is removed by the next sync, without a charge or credit', async () => {
      await onModulesMidJanuary();
      await t.prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SELL_MORE, enabled: true } });
      await t.prisma.moduleBillingProduct.create({
        data: { organisationId: orgId, key: `org:${orgId}:SELL_MORE`, stripeProductId: 'prod_old_sm', name: 'Sell More' },
      });
      stripe.sub.items.data.push({
        id: 'si_old_sm',
        quantity: 1,
        metadata: { moduleBillingKey: 'org:SELL_MORE' },
        price: { id: 'price_old_sm', unit_amount: 9900, currency: 'aud', product: 'prod_old_sm', recurring: { interval: 'month' } },
      });
      await t.app.get(ModuleBillingService).reconcileAll();
      expect(stripe.sub.items.data.some((i) => i.id === 'si_old_sm')).toBe(false);
      expect(stripe.sub.items.data).toHaveLength(8);
      expect(stripe.immediateInvoices).toEqual([]);
      const removal = stripe.calls.find((c) => c.kind === 'subscriptions.update');
      expect(removal?.params).toMatchObject({ proration_behavior: 'none' });
    });

    it('opt-in shows the fee without Sell More', async () => {
      await t.prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SELL_MORE, enabled: true } });
      const res = await optIn(false).expect(200);
      expect(res.body.newMonthlyMinor).toBe(88200);
    });
  });

  describe('opt-in (task 3)', () => {
    it('confirm=false previews plan vs modules and changes nothing', async () => {
      const res = await optIn(false).expect(200);
      expect(res.body).toMatchObject({
        type: 'PREVIEW',
        billingModel: 'PLAN',
        startsOn: '2027-01-01',
        currency: 'AUD',
        monthlyFeeMinor: 88200,
        complete: true,
        currentPlan: { name: 'Enterprise', currency: 'AUD', amountMinor: 8 * 14900, interval: 'month' },
        nextInvoiceOn: '2027-01-01',
        currentMonthlyMinor: 8 * 14900,
        newMonthlyMinor: 88200,
      });
      expect(res.body.lines).toEqual(res.body.sites);
      expect(res.body.sites).toHaveLength(8);
      expect(res.body.sites[0]).toMatchObject({ billingCode: 'CC-4410', priceKey: 'MFC_CONNECT', monthlyFeeMinor: 12900 });
      expect(stripe.writes()).toEqual([]);
      expect((await t.prisma.organisation.findUniqueOrThrow({ where: { id: orgId } })).billingModel).toBe('PLAN');
    });

    it('Enterprise Admin gets 403 SAVERS_VIEW_ONLY; site admin 403; no token 401', async () => {
      const v = await optIn(true, viewOnlyAdmin).expect(403);
      expect(v.body.code).toBe('SAVERS_VIEW_ONLY');
      await optIn(true, siteAdmin).expect(403);
      await http().post('/api/v1/billing/modules/switch').send({ confirm: true }).expect(401);
      expect(stripe.writes()).toEqual([]);
    });

    it('confirm: plan until the 1st, then one $882 invoice with 8 site lines carrying billing codes', async () => {
      const res = await optIn(true).expect(200);
      expect(res.body).toMatchObject({ type: 'SWITCHED', billingModel: 'MODULES', startsOn: '2027-01-01', monthlyFeeMinor: 88200 });

      const org = await t.prisma.organisation.findUniqueOrThrow({ where: { id: orgId } });
      expect(org.billingModel).toBe(BillingModel.MODULES);
      const sub = await t.prisma.orgSubscription.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(sub.modulesBillingFrom?.toISOString()).toBe(JAN_1.toISOString());
      expect(sub.stripeScheduleId).toBeTruthy();

      // No charge today; the subscription keeps the plan item.
      expect(stripe.immediateInvoices).toEqual([]);
      expect(stripe.sub.items.data.map((i) => i.id)).toEqual(['si_plan']);
      const sched = stripe.schedules.get(sub.stripeScheduleId!)!;
      expect(sched.phases[0]).toMatchObject({ end_date: unix(JAN_1), proration_behavior: 'none' });
      expect(sched.phases[1]).toMatchObject({ billing_cycle_anchor: 'phase_start', proration_behavior: 'create_prorations' });

      // The org switches are written down explicitly so nothing changes when the plan stops deciding.
      const orgRows = await t.prisma.orgModule.findMany({ where: { organisationId: orgId }, orderBy: { module: 'asc' } });
      expect(orgRows.filter((r) => r.module === 'MFC' || r.module === 'CONNECT').map((r) => r.enabled)).toEqual([true, true]);

      const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { organisationId: orgId, action: 'billing.modules_opt_in' } });
      expect(audit.area).toBe(AuditArea.MODULES);

      // On the 1st Stripe starts the modules phase.
      const invoice = stripe.startModulesPhase(sub.stripeScheduleId!);
      expect(invoice.total).toBe(88200);
      expect(invoice.lines).toHaveLength(8);
      expect(invoice.lines.map((l) => l.name)).toEqual([
        'Store 1 · Make Food Count + Saveful Connect · CC-4410',
        'Store 2 · Make Food Count + Saveful Connect',
        'Store 3 · Make Food Count + Saveful Connect',
        'Store 4 · Make Food Count + Saveful Connect',
        'Store 5 · Make Food Count + Saveful Connect',
        'Store 6 · Make Food Count · CC-4415',
        'Store 7 · Make Food Count',
        'Store 8 · Saveful Connect',
      ]);

      // A second confirm is refused.
      const again = await optIn(true).expect(409);
      expect(again.body.code).toBe('SAVERS_ALREADY_MODULE_BILLING');

      // Plan checkout / change-plan are closed for MODULES orgs (MODULE_BILLING_ACTIVE).
      const owner = await createUser(t.prisma, { firstName: 'Olive', lastName: 'Owner' });
      const ownerToken = t.token({ sub: owner.id, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
      const change = await http().post('/api/v1/billing/change-plan').set('Authorization', `Bearer ${ownerToken}`).send({ planId: 1 }).expect(409);
      expect(change.body.error).toBe('MODULE_BILLING_ACTIVE');
      const ent = await t.app.get(SubscriptionAccessService).getEntitlements({ sub: 1, email: '', orgId, orgType: OrgType.BUSINESS_MULTI } as never);
      expect(ent).toMatchObject({ billingModel: 'MODULES', modules: ['MFC', 'CONNECT'], maxSites: null });
    });

    it('refuses a trialing, past-due or invoice-billed organisation with a reason', async () => {
      await t.prisma.orgSubscription.update({ where: { organisationId: orgId }, data: { status: SubscriptionStatus.PAST_DUE } });
      let res = await optIn(true).expect(409);
      expect(res.body).toMatchObject({ code: 'SAVERS_MODULE_BILLING_UNAVAILABLE', details: { reason: 'PAST_DUE' } });
      await t.prisma.orgSubscription.update({ where: { organisationId: orgId }, data: { status: SubscriptionStatus.TRIALING } });
      res = await optIn(true).expect(409);
      expect(res.body.details.reason).toBe('TRIALING');
      await t.prisma.orgSubscription.update({ where: { organisationId: orgId }, data: { status: SubscriptionStatus.ACTIVE, stripeSubscriptionId: null } });
      res = await optIn(true).expect(409);
      expect(res.body.details.reason).toBe('NOT_CARD_BILLED');
      expect(stripe.writes()).toEqual([]);
    });

    it('platform admin can switch an organisation on request (reason required)', async () => {
      const url = `/api/v1/admin/organisations/${orgId}/billing/modules-switch`;
      const bad = await http().post(url).set('Authorization', `Bearer ${platformAdmin}`).send({ reason: '' }).expect(400);
      expect(bad.body.code).toBe('SAVERS_REASON_REQUIRED');
      await http().post(url).set('Authorization', `Bearer ${superAdmin}`).send({ reason: 'asked by owner' }).expect(403);
      const ok = await http().post(url).set('Authorization', `Bearer ${platformAdmin}`).send({ reason: 'Requested by the owner by email' }).expect(200);
      expect(ok.body.type).toBe('SWITCHED');
      const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { organisationId: orgId, action: 'billing.modules_opt_in' } });
      expect(audit.newValue).toMatchObject({ via: 'ADMIN', reason: 'Requested by the owner by email' });
    });
  });

  describe('upgrades and downgrades mid-month (tasks 4–5)', () => {
    it('upgrade on the 15th: access the same minute and an immediate prorated invoice', async () => {
      await onModulesMidJanuary();
      // Store 8 has Connect only ($79); MFC on → MFC+Connect ($129).
      const res = await putModules({ sites: [{ siteId: siteIds[7], module: 'MFC', enabled: true }] }).expect(200);
      expect(res.body.sites[7].modules.MFC).toBe(true);
      expect(res.body.chargedNowMinor).toBe(6450);
      expect(await t.app.get(ModuleAccessService).isEffective(siteIds[7], ModuleKey.MFC)).toBe(true);

      const updates = stripe.calls.filter((c) => c.kind === 'subscriptions.update');
      expect(updates).toHaveLength(1);
      expect(updates[0].params).toMatchObject({ proration_behavior: 'always_invoice' });
      expect(stripe.immediateInvoices).toEqual([{ lines: [{ name: 'Store 8 · Make Food Count + Saveful Connect', amount: 12900 }] }]);
      expect(stripe.renewalInvoice().total).toBe(88200 + 5000);
    });

    it('downgrade: no credit, access until the 1st, item gone from next invoice; re-enabling before the 1st costs nothing', async () => {
      await onModulesMidJanuary();
      const res = await putModules({ sites: [{ siteId: siteIds[1], module: 'MFC', enabled: false }] }).expect(200);
      // Still on until 1 Feb (Melbourne), shown with the date.
      expect(res.body.sites[1].modules.MFC).toBe(true);
      expect(res.body.sites[1].offFrom).toEqual({ MFC: FEB_1.toISOString() });
      expect(res.body.chargedNowMinor).toBe(0);
      expect(await t.app.get(ModuleAccessService).isEffective(siteIds[1], ModuleKey.MFC)).toBe(true);
      const down = stripe.calls.filter((c) => c.kind === 'subscriptions.update');
      expect(down).toHaveLength(1);
      expect(down[0].params).toMatchObject({ proration_behavior: 'none' });
      expect(stripe.immediateInvoices).toEqual([]);
      expect(stripe.renewalInvoice().total).toBe(88200 - 5000); // Store 2 is Connect only next month

      // Changed their mind on the 20th: back on, not charged again.
      t.clock.at = new Date('2027-01-20T01:00:00Z');
      stripe.calls = [];
      const back = await putModules({ sites: [{ siteId: siteIds[1], module: 'MFC', enabled: true }] }).expect(200);
      expect(back.body.sites[1].offFrom).toEqual({});
      const up = stripe.calls.filter((c) => c.kind === 'subscriptions.update');
      expect(up).toHaveLength(1);
      expect(up[0].params).toMatchObject({ proration_behavior: 'none' });
      expect(stripe.immediateInvoices).toEqual([]);
      expect(stripe.renewalInvoice().total).toBe(88200);

      // Off again; on 1 Feb the sweep turns it off and access ends.
      await putModules({ sites: [{ siteId: siteIds[1], module: 'MFC', enabled: false }] }).expect(200);
      t.clock.at = new Date(FEB_1.getTime() + 5 * 60_000);
      expect(await t.app.get(ModuleAccessService).isEffective(siteIds[1], ModuleKey.MFC)).toBe(false);
      await t.app.get(ModuleBillingService).sweepSwitchOffs();
      const row = await t.prisma.siteModule.findUniqueOrThrow({ where: { siteId_module: { siteId: siteIds[1], module: ModuleKey.MFC } } });
      expect(row.enabled).toBe(false);
      const audits = await t.prisma.auditLog.findMany({ where: { organisationId: orgId, entityId: siteIds[1] }, orderBy: { id: 'asc' } });
      expect(audits.map((a) => a.action)).toEqual([
        'module.site_switch_off_scheduled',
        'module.site_switch_off_cancelled',
        'module.site_switch_off_scheduled',
      ]);
    });

    it('turning every paid module off keeps a $0 line so the subscription (and access) stays', async () => {
      await onModulesMidJanuary();
      await putModules({ org: { MFC: false, CONNECT: false } }).expect(200);
      expect(stripe.renewalInvoice()).toMatchObject({ total: 0, lines: [{ amount: 0 }] });
      expect(stripe.immediateInvoices).toEqual([]);
    });

    it('a new site is billed now; the reconcile job never charges', async () => {
      await onModulesMidJanuary();
      const site = await createSite(t.prisma, orgId, { name: 'Store 9' });
      await t.app.get(BillingService).syncSiteQuantity(orgId);
      expect(stripe.immediateInvoices).toEqual([{ lines: [{ name: 'Store 9 · Make Food Count + Saveful Connect', amount: 12900 }] }]);

      // Drift (e.g. a failed sync) is fixed by the reconcile without a charge.
      await t.prisma.siteModule.create({ data: { siteId: site.id, module: ModuleKey.CONNECT, enabled: false } });
      stripe.immediateInvoices = [];
      await t.app.get(ModuleBillingService).reconcileAll();
      expect(stripe.immediateInvoices).toEqual([]);
      expect(stripe.renewalInvoice().total).toBe(88200 + 7900);
    });
  });

  describe('billing code (task 2)', () => {
    it('platform admin sets it (audited; invoice name follows); enterprise users get 403; validation', async () => {
      await onModulesMidJanuary();
      const url = `/api/v1/admin/sites/${siteIds[1]}/billing-code`;
      await http().put(url).set('Authorization', `Bearer ${superAdmin}`).send({ billingCode: 'X', reason: 'Set up' }).expect(403);
      const noReason = await http().put(url).set('Authorization', `Bearer ${platformAdmin}`).send({ billingCode: 'X' }).expect(400);
      expect(noReason.body.message ?? noReason.body.code).toBeTruthy();
      await http().put(url).set('Authorization', `Bearer ${platformAdmin}`).send({ billingCode: 'x'.repeat(41), reason: 'Set up' }).expect(400);
      await http().put(url).set('Authorization', `Bearer ${platformAdmin}`).send({ billingCode: 'CC-4411', reason: 'Set up at onboarding' }).expect(200);

      expect((await t.prisma.site.findUniqueOrThrow({ where: { id: siteIds[1] } })).billingCode).toBe('CC-4411');
      const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'site.billing_code_set', entityId: siteIds[1] } });
      expect(audit).toMatchObject({ area: AuditArea.MODULES, previousValue: { billingCode: null } });
      expect(stripe.renewalInvoice().lines[1].name).toBe('Store 2 · Make Food Count + Saveful Connect · CC-4411');
      expect(stripe.immediateInvoices).toEqual([]);

      const view = await http().get('/api/v1/savers/modules').set('Authorization', `Bearer ${viewOnlyAdmin}`).expect(200);
      expect(view.body.billingModel).toBe('MODULES');
      expect(view.body.sites[1].billingCode).toBe('CC-4411');
    });
  });

  describe('failed payments (task 7)', () => {
    const event = (id: string, type: string, invoice: Record<string, unknown>) =>
      ({ id, type, data: { object: { id: 'in_1', customer: 'cus_mod_1', currency: 'aud', amount_due: 88200, amount_paid: 0, attempt_count: 1, hosted_invoice_url: 'https://invoice.stripe.com/i/abc', parent: { subscription_details: { subscription: 'sub_mod_1' } }, ...invoice } } }) as unknown as Stripe.Event;

    it('one notice per attempt (replays do nothing), PAST_DUE as before, thank-you after payment, past-due list', async () => {
      const hooks = t.app.get(StripeWebhookService);
      await hooks.handleEvent(event('evt_1', 'invoice.payment_failed', {}));
      await hooks.handleEvent(event('evt_1', 'invoice.payment_failed', {})); // same event replayed
      await hooks.handleEvent(event('evt_2', 'invoice.payment_failed', {})); // another event, same attempt
      expect(pushes).toHaveLength(1);
      expect(pushes[0]).toMatchObject({
        title: "Your payment didn't go through",
        body: "Your Saveful payment didn't go through. Please check your card details.",
        data: { type: 'BILLING_PAYMENT_FAILED' },
      });
      expect(pushes[0].targetUserIds?.sort()).toEqual(adminUserIds.map(String).sort());
      expect(emails.length).toBeGreaterThan(0);
      expect(emails[0].text).toContain('https://invoice.stripe.com/i/abc');
      expect((await t.prisma.orgSubscription.findUniqueOrThrow({ where: { organisationId: orgId } })).status).toBe('PAST_DUE');

      const list = await http().get('/api/v1/admin/billing/past-due').set('Authorization', `Bearer ${platformAdmin}`).expect(200);
      expect(list.body.rows).toEqual([
        expect.objectContaining({ orgId, amountMinor: 88200, currency: 'AUD', attempts: 1, billingModel: 'PLAN' }),
      ]);
      await http().get('/api/v1/admin/billing/past-due').set('Authorization', `Bearer ${superAdmin}`).expect(403);

      await hooks.handleEvent(event('evt_3', 'invoice.payment_failed', { attempt_count: 2 }));
      expect(pushes).toHaveLength(2);
      const again = await http().get('/api/v1/admin/billing/past-due').set('Authorization', `Bearer ${platformAdmin}`).expect(200);
      expect(again.body.rows[0].attempts).toBe(2);

      await hooks.handleEvent(event('evt_4', 'invoice.paid', { amount_paid: 88200, attempt_count: 3 }));
      await hooks.handleEvent(event('evt_5', 'invoice.payment_succeeded', { amount_paid: 88200, attempt_count: 3 }));
      expect(pushes).toHaveLength(3);
      expect(pushes[2]).toMatchObject({ title: 'Payment received, thanks', data: { type: 'BILLING_PAYMENT_RECOVERED' } });
      expect((await t.prisma.orgSubscription.findUniqueOrThrow({ where: { organisationId: orgId } })).status).toBe('ACTIVE');
      const payment = await t.prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: 'in_1' } });
      expect(payment.status).toBe(PaymentStatus.PAID);
    });

    it('an ordinary paid renewal sends nothing', async () => {
      await t.app.get(StripeWebhookService).handleEvent(event('evt_9', 'invoice.paid', { amount_paid: 88200 }));
      expect(pushes).toEqual([]);
    });
  });
});

import { AuditArea, BillingModule, ModuleKey, OrgRole, PlanScope, SubscriptionStatus } from '@prisma/client';
import * as request from 'supertest';
// No esModuleInterop: a default import of stripe is undefined at runtime (see billing/services/stripe.service.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_BUSINESS_PM_PURPOSE } from '../../src/modules/payments/payments.constants';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { ACTIVATION_AUDIT_ACTION } from '../../src/modules/savers/activation/activation.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { createSaversApp, EnterpriseRole, OrgType, SaversTestApp, SiteRole } from './utils/savers-app';
import { recordFixture } from './utils/contract-fixtures';

const NOW = new Date('2026-12-13T03:00:00Z');
/** ATO's published example ABN (valid checksum). */
const VALID_ABN = '51824753556';
const signer = new Stripe('sk_test_signing_only');

/** A Stripe-shaped event signed with the endpoint secret from .env.test. */
function signed(source: 'PLATFORM' | 'CONNECT', event: Record<string, unknown>) {
  const payload = JSON.stringify({ object: 'event', created: Math.floor(NOW.getTime() / 1000), ...event });
  const secret = source === 'PLATFORM' ? process.env.STRIPE_PAYMENTS_WEBHOOK_SECRET! : process.env.STRIPE_CONNECT_WEBHOOK_SECRET!;
  return { payload, signature: signer.webhooks.generateTestHeaderString({ payload, secret }) };
}

const READY_SITE = {
  marketCode: 'AU',
  latitude: -37.81,
  longitude: 144.96,
  timezone: 'Australia/Melbourne',
  collectionDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
  collectionStartTime: '15:00',
  collectionEndTime: '17:00',
  collectionInstructions: 'Ask at the front counter.',
};

describe('S4 activation (B00), payouts and webhooks over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let melbourne: number;
  let sydney: number;
  let bare: number;
  let otherOrgSite: number;
  let owner: string;
  let staff: string;
  let viewOnly: string;
  let charity: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const getActivation = (token = owner) => http().get('/api/v1/savers/activation').set(as(token));

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  /**
   * A single-owner, two-store business (Melbourne VIC, Sydney NSW) with Savers switched on by Saveful, plus a bare
   * site with no collection details. Staff at Melbourne. An enterprise org with a view-only admin. A charity.
   */
  beforeEach(async () => {
    t.clock.at = NOW;
    t.notifier.sent = [];
    t.payments.fakeReset();
    t.queue.jobs = [];
    t.queue.fail = false;
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['stripe_webhook_events', 'audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);

    const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, registrationNumber: VALID_ABN, region: 'AU' });
    orgId = org.id;
    melbourne = (await createSite(prisma, orgId, { name: 'Melbourne', postcode: '3000', ...READY_SITE })).id;
    sydney = (await createSite(prisma, orgId, { name: 'Sydney', address: '1 George St, Sydney NSW 2000', ...READY_SITE, timezone: 'Australia/Sydney' })).id;
    bare = (await createSite(prisma, orgId, { name: 'Pop-up', marketCode: 'AU' })).id;
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    const markets = t.app.get(MarketSettingsService);
    await Promise.all([melbourne, sydney, bare].map((id) => markets.invalidateSite(id)));

    const ownerUser = await createUser(prisma, { email: 'owner@bakery.test' });
    await prisma.orgMemeberShip.create({ data: { userId: ownerUser.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerUser.id, email: 'owner@bakery.test', orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });

    const staffUser = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: staffUser.id, organisationId: orgId } });
    await prisma.siteAccess.create({ data: { userId: staffUser.id, siteId: melbourne, organisationId: orgId, siteRole: SiteRole.STAFF, grantedBy: ownerUser.id } });
    staff = t.token({ sub: staffUser.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: melbourne, siteRole: SiteRole.STAFF });

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    const ent = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' });
    await prisma.orgSubscription.create({ data: { organisationId: ent.id, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    const viewer = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: viewer.id, organisationId: ent.id, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN } });
    viewOnly = t.token({ sub: viewer.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN });

    otherOrgSite = (await createSite(prisma, ent.id, READY_SITE)).id;
    const charityOrg = await createOrganisation(prisma, { organizationType: OrgType.CHARITY_SINGLE });
    charity = t.token({ sub: (await createUser(prisma)).id, orgId: charityOrg.id, orgType: OrgType.CHARITY_SINGLE });
  });

  const foodSafety = (registrations = [{ state: 'VIC', number: 'VIC-123' }, { state: 'NSW', number: 'NSW-456' }], token = owner) =>
    http()
      .post('/api/v1/savers/activation/food-safety')
      .set(as(token))
      .send({ foodRegistrations: registrations, insuranceConfirmed: true, declarationText: 'I confirm the food is safe…' });
  const setSites = (siteIds: number[], token = owner) =>
    http().put('/api/v1/savers/activation/sites').set(as(token)).send({ siteIds });
  const payoutLink = (target = 'APP', token = owner) =>
    http().post('/api/v1/savers/activation/payout-link').set(as(token)).send({ target });
  const activate = (body: Record<string, unknown> = { termsVersion: SAVERS_TERMS_VERSION, accepted: true }, token = owner) =>
    http().post('/api/v1/savers/activation/activate').set(as(token)).set('User-Agent', 'SavefulBusiness/2.0').send(body);
  const webhook = (source: 'PLATFORM' | 'CONNECT', event: Record<string, unknown>, signature?: string) => {
    const s = signed(source, event);
    return http()
      .post(`/api/v1/payments/webhook/${source === 'PLATFORM' ? 'stripe' : 'stripe-connect'}`)
      .set('Content-Type', 'application/json')
      .set('stripe-signature', signature ?? s.signature)
      .send(s.payload);
  };
  const accountUpdated = (accountId: string, id = `evt_${accountId}_${Date.now()}`) =>
    webhook('CONNECT', { id, type: 'account.updated', account: accountId, data: { object: { id: accountId, object: 'account' } } });

  /** Onboarding through the API and a signed webhook: payout account verified. */
  async function verifyPayouts(): Promise<string> {
    await payoutLink().expect(200);
    const account = await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } });
    t.payments.fakeVerify(account.providerAccountId);
    await accountUpdated(account.providerAccountId).expect(200);
    return account.providerAccountId;
  }

  async function completeAllSteps() {
    await foodSafety().expect(200);
    await setSites([melbourne, sydney]).expect(200);
    await verifyPayouts();
  }

  describe('checklist (GET /savers/activation)', () => {
    it('a fresh business: NOT_STARTED, market and commission, $10 → $7.60, nothing to activate yet', async () => {
      const res = await getActivation().expect(200);
      recordFixture('business/activation.json', res.body, 'response200NotStarted');
      expect(res.body).toEqual({
        status: 'NOT_STARTED',
        market: {
          code: 'AU',
          currency: 'AUD',
          commissionBps: 2000,
          donationEnabled: true,
          donationShareBps: 1000,
          donationRecipientName: 'Thankful for Farmers (Thankful Foundation)',
        },
        example: { saleMinor: 1000, feeMinor: 50, netMinor: 950, businessGetsMinor: 760, savefulShareMinor: 190, donationMinor: 19, savefulKeepsMinor: 171 },
        steps: {
          businessDetails: { state: 'DONE', missing: [] },
          payoutAccount: { state: 'TODO', requirementsDue: [] },
          foodSafety: { state: 'TODO', statesRequiringRegistration: [] },
          sites: { state: 'TODO', selected: [] },
        },
        termsVersion: SAVERS_TERMS_VERSION,
        acceptedTermsVersion: null,
        canActivate: false,
      });
    });

    it('every combination of the four steps: canActivate only when all four are DONE (R-ACT-01)', async () => {
      const prisma = t.prisma;
      const account = await prisma.payoutAccount.create({
        data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_combo', country: 'AU' },
      });
      for (let mask = 0; mask < 16; mask++) {
        const details = Boolean(mask & 1);
        const payout = Boolean(mask & 2);
        const food = Boolean(mask & 4);
        const sites = Boolean(mask & 8);

        await prisma.organisation.update({ where: { id: orgId }, data: { registrationNumber: details ? VALID_ABN : '12345678901' } });
        await prisma.payoutAccount.update({
          where: { id: account.id },
          data: payout
            ? { chargesEnabled: true, payoutsEnabled: true, requirementsDue: [] }
            : { chargesEnabled: false, payoutsEnabled: false, requirementsDue: ['external_account'] },
        });
        await prisma.saversActivation.deleteMany({ where: { organisationId: orgId } });
        await prisma.organisationVerification.deleteMany({ where: { organisationId: orgId } });
        if (food) {
          await prisma.saversActivation.create({ data: { organisationId: orgId, foodSafetyDeclaredAt: NOW, foodSafetyDeclarationText: 'x' } });
          await prisma.organisationVerification.create({
            data: { organisationId: orgId, insuranceConfirmedAt: NOW, foodRegistrations: [{ state: 'VIC', number: 'V1' }] },
          });
        }
        await prisma.saversSite.deleteMany({ where: { organisationId: orgId } });
        if (sites) await prisma.saversSite.create({ data: { organisationId: orgId, siteId: melbourne } });

        const res = await getActivation().expect(200);
        const label = `details=${details} payout=${payout} food=${food} sites=${sites}`;
        expect({ label, steps: stepStates(res.body.steps) }).toEqual({
          label,
          steps: {
            businessDetails: details ? 'DONE' : 'TODO',
            payoutAccount: payout ? 'DONE' : 'VERIFY',
            foodSafety: food ? 'DONE' : 'TODO',
            sites: sites ? 'DONE' : 'TODO',
          },
        });
        expect({ label, canActivate: res.body.canActivate }).toEqual({ label, canActivate: mask === 15 });
        if (!details) expect(res.body.steps.businessDetails.missing).toEqual(['abn']);
      }
    });

    it('sites: why a site is not ready, and the states that need a food registration', async () => {
      await setSites([melbourne, sydney, bare]).expect(200);
      await foodSafety([{ state: 'VIC', number: 'VIC-123' }]).expect(200);
      const res = await getActivation().expect(200);
      expect(res.body.steps.sites).toEqual({
        state: 'TODO',
        selected: [
          { siteId: melbourne, name: 'Melbourne', missing: [] },
          { siteId: sydney, name: 'Sydney', missing: [] },
          { siteId: bare, name: 'Pop-up', missing: ['geolocation', 'timezone', 'collectionHours', 'collectionInstructions'] },
        ],
      });
      // Melbourne (postcode 3000) → VIC, Sydney (address "… NSW 2000") → NSW. Only VIC registered.
      expect(res.body.steps.foodSafety).toEqual({ state: 'TODO', statesRequiringRegistration: ['NSW', 'VIC'] });
      expect(res.body.status).toBe('PENDING_VERIFICATION');

      await foodSafety().expect(200);
      await setSites([melbourne, sydney]).expect(200);
      const ready = await getActivation().expect(200);
      expect(stepStates(ready.body.steps)).toMatchObject({ foodSafety: 'DONE', sites: 'DONE' });
    });

    it('a site with no recognisable state, or with Savers switched off later, is flagged', async () => {
      await t.prisma.site.update({ where: { id: melbourne }, data: { postcode: null, address: 'Somewhere' } });
      await setSites([melbourne, sydney]).expect(200);
      await t.prisma.siteModule.create({ data: { siteId: sydney, module: ModuleKey.SAVERS, enabled: false } });
      const res = await getActivation().expect(200);
      expect(res.body.steps.sites.selected.map((s: { missing: string[] }) => s.missing)).toEqual([['state'], ['saversOff']]);
    });
  });

  describe('details entered during setup, with no paid plan', () => {
    const put = (path: string, body: object, token = owner) => http().put(`/api/v1/savers/activation/${path}`).set(as(token)).send(body);
    const details = {
      collectionDays: ['mon', 'fri'], collectionStartTime: '15:00', collectionEndTime: '18:00',
      collectionInstructions: 'Front counter.', timezone: 'Australia/Melbourne',
    };

    it('an ABN finishes step 1; one with a wrong check digit does not', async () => {
      await t.prisma.organisation.update({ where: { id: orgId }, data: { registrationNumber: null } });
      const wrong = await put('business-details', { abn: '51 824 753 557' }).expect(200);
      expect((wrong.body as { steps: object }).steps).toMatchObject({ businessDetails: { state: 'TODO', missing: ['abn'] } });
      const ok = await put('business-details', { abn: '51 824 753 556' }).expect(200);
      expect((ok.body as { steps: object }).steps).toMatchObject({ businessDetails: { state: 'DONE', missing: [] } });
    });

    it('site details are read, saved and clear the matching reasons', async () => {
      await setSites([bare]).expect(200);
      const before = await http().get(`/api/v1/savers/activation/sites/${bare}/details`).set(as(owner)).expect(200);
      expect(before.body).toMatchObject({ siteId: bare, siteName: 'Pop-up', collectionInstructions: null });
      const saved = await put(`sites/${bare}/details`, details).expect(200);
      const missing = (saved.body as { steps: { sites: { selected: { missing: string[] }[] } } }).steps.sites.selected[0].missing;
      for (const reason of ['timezone', 'collectionHours', 'collectionInstructions']) expect(missing).not.toContain(reason);
      const after = await http().get(`/api/v1/savers/activation/sites/${bare}/details`).set(as(owner)).expect(200);
      expect(after.body).toMatchObject(details);
    });

    it('refuses bad values, other organisations and staff', async () => {
      await put(`sites/${bare}/details`, { ...details, collectionEndTime: '14:00' }).expect(400);
      await put(`sites/${bare}/details`, { ...details, timezone: 'Mars/Base' }).expect(400);
      await put(`sites/${bare}/details`, { ...details, collectionDays: [] }).expect(400);
      await put(`sites/${otherOrgSite}/details`, details).expect(404);
      await http().get(`/api/v1/savers/activation/sites/${otherOrgSite}/details`).set(as(owner)).expect(404);
      await put(`sites/${melbourne}/details`, details, staff).expect(403);
      await put('business-details', { abn: VALID_ABN }, staff).expect(403);
    });
  });

  describe('sites and food safety writes', () => {
    it('only sites of this organisation with Savers switched on (R-ACT-05)', async () => {
      const foreign = await setSites([melbourne, otherOrgSite]).expect(404);
      expect(foreign.body.code).toBe('SAVERS_FORBIDDEN_SITE');
      await t.prisma.siteModule.create({ data: { siteId: sydney, module: ModuleKey.SAVERS, enabled: false } });
      const off = await setSites([sydney]).expect(403);
      expect(off.body).toMatchObject({ code: 'SAVERS_MODULE_OFF', details: { siteId: sydney } });
      expect(await t.prisma.saversSite.count()).toBe(0);
    });

    it('PUT replaces the list; food safety stores the declaration and the verification record (R-ACT-03)', async () => {
      await setSites([melbourne, sydney]).expect(200);
      await setSites([sydney]).expect(200);
      expect((await t.prisma.saversSite.findMany()).map((s) => s.siteId)).toEqual([sydney]);

      await foodSafety().expect(200);
      const v = await t.prisma.organisationVerification.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(v.foodRegistrations).toEqual([{ state: 'VIC', number: 'VIC-123' }, { state: 'NSW', number: 'NSW-456' }]);
      expect(v.insuranceConfirmedAt).not.toBeNull();
      const a = await t.prisma.saversActivation.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(a.foodSafetyDeclarationText).toBe('I confirm the food is safe…');
      await http()
        .post('/api/v1/savers/activation/food-safety')
        .set(as(owner))
        .send({ foodRegistrations: [], insuranceConfirmed: false, declarationText: 'x' })
        .expect(400);
    });
  });

  describe('payout account (Stripe Connect via the fake provider)', () => {
    it('payout-link creates one account per organisation and returns a link through our https redirect', async () => {
      const first = await payoutLink('APP').expect(200);
      recordFixture('business/activation-payout-link.json', first.body, 'response200');
      const second = await payoutLink('PORTAL').expect(200);
      expect(await t.prisma.payoutAccount.count()).toBe(1);
      expect(t.payments.accounts.size).toBe(1);
      const account = await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(account).toMatchObject({ provider: 'FAKE', country: 'AU', payoutsEnabled: false });

      const link = new URL(first.body.url);
      expect(link.searchParams.get('return_url')).toBe('https://svforb.test/api/v1/savers/activation/stripe-return?target=APP&result=RETURN');
      expect(link.searchParams.get('refresh_url')).toBe('https://svforb.test/api/v1/savers/activation/stripe-return?target=APP&result=REFRESH');
      expect(new URL(second.body.url).searchParams.get('return_url')).toContain('target=PORTAL');
      expect(Date.parse(first.body.expiresAt)).toBeGreaterThan(0);

      const res = await getActivation().expect(200);
      expect(res.body.steps.payoutAccount).toEqual({
        state: 'VERIFY',
        requirementsDue: ['business_profile.url', 'external_account', 'tos_acceptance.date'],
      });
      expect(res.body.status).toBe('PENDING_VERIFICATION');
    });

    it('account.updated flips the step to DONE; losing payouts notifies once and goes back to VERIFY (R-ACT-04)', async () => {
      const accountId = await verifyPayouts();
      expect((await getActivation().expect(200)).body.steps.payoutAccount).toEqual({ state: 'DONE', requirementsDue: [] });
      expect(t.notifier.sent).toEqual([]);

      t.payments.fakeSetAccount(accountId, { payoutsEnabled: false, requirementsDue: ['external_account'] });
      await accountUpdated(accountId, 'evt_lost_1').expect(200);
      await accountUpdated(accountId, 'evt_lost_2').expect(200); // still lost: no second notification
      expect(t.notifier.sent).toEqual([{ type: 'SAVERS_VERIFICATION_CHANGED', organisationId: orgId }]);
      const account = await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(account.payoutsLostAt?.toISOString()).toBe(NOW.toISOString());
      expect((await getActivation().expect(200)).body.steps.payoutAccount.state).toBe('VERIFY');

      t.payments.fakeVerify(accountId);
      await accountUpdated(accountId, 'evt_back').expect(200);
      expect((await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } })).payoutsLostAt).toBeNull();
    });
  });

  describe('webhooks', () => {
    it('a bad signature is 400 and nothing is stored or processed', async () => {
      await payoutLink().expect(200);
      const account = await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } });
      t.payments.fakeVerify(account.providerAccountId);
      const event = { id: 'evt_forged', type: 'account.updated', account: account.providerAccountId, data: { object: {} } };

      await webhook('CONNECT', event, 't=1,v1=deadbeef').expect(400);
      // Signed with the other endpoint's secret.
      const wrongSecret = signed('PLATFORM', event);
      await http()
        .post('/api/v1/payments/webhook/stripe-connect')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', wrongSecret.signature)
        .send(wrongSecret.payload)
        .expect(400);
      await http().post('/api/v1/payments/webhook/stripe-connect').set('Content-Type', 'application/json').send('{}').expect(400);

      expect(await t.prisma.stripeWebhookEvent.count()).toBe(0);
      expect(t.queue.jobs).toEqual([]);
      expect((await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } })).payoutsEnabled).toBe(false);
    });

    it('a duplicate delivery is acknowledged and processed once; dedupe is per endpoint', async () => {
      await payoutLink().expect(200);
      const account = await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } });
      const event = { id: 'evt_dup', type: 'account.updated', account: account.providerAccountId, data: { object: {} } };

      expect((await webhook('CONNECT', event).expect(200)).body).toEqual({ received: true });
      expect((await webhook('CONNECT', event).expect(200)).body).toEqual({ received: true, duplicate: true });
      expect(t.queue.jobs).toHaveLength(1);

      // The same id at the platform endpoint, and a billing row with that id, do not block each other.
      await t.prisma.stripeWebhookEvent.create({ data: { stripeEventId: 'evt_dup', type: 'account.updated' } });
      expect((await webhook('PLATFORM', event).expect(200)).body).toEqual({ received: true });
      const rows = await t.prisma.stripeWebhookEvent.findMany({ orderBy: { id: 'asc' } });
      expect(rows.map((r) => r.source)).toEqual(['CONNECT', 'BILLING', 'PLATFORM']);
    });

    it('if queueing fails the marker is removed, so Stripe\'s retry is processed', async () => {
      await payoutLink().expect(200);
      const account = await t.prisma.payoutAccount.findUniqueOrThrow({ where: { organisationId: orgId } });
      const event = { id: 'evt_retry', type: 'account.updated', account: account.providerAccountId, data: { object: {} } };
      t.queue.fail = true;
      await webhook('CONNECT', event).expect(500);
      expect(await t.prisma.stripeWebhookEvent.count()).toBe(0);
      t.queue.fail = false;
      expect((await webhook('CONNECT', event).expect(200)).body).toEqual({ received: true });
    });

    it('unknown accounts and event types are acknowledged and ignored', async () => {
      await accountUpdated('acct_someone_else').expect(200);
      await webhook('PLATFORM', { id: 'evt_pi', type: 'payment_intent.created', data: { object: {} } }).expect(200);
      expect(await t.prisma.payoutAccount.count()).toBe(0);
    });
  });

  describe('activate (R-ACT-01/02)', () => {
    it('cannot activate without a verified payout account, food safety, ready sites or ticked current terms', async () => {
      await foodSafety().expect(200);
      await setSites([melbourne, sydney]).expect(200);

      const noPayout = await activate().expect(409);
      expect(noPayout.body.code).toBe('SAVERS_PAYOUT_NOT_READY');

      await verifyPayouts();
      expect((await activate({ termsVersion: SAVERS_TERMS_VERSION, accepted: false }).expect(400)).body.code).toBe('SAVERS_TERMS_REQUIRED');
      expect((await activate({ termsVersion: 'savers-business-2025-01', accepted: true }).expect(400)).body).toMatchObject({
        code: 'SAVERS_TERMS_REQUIRED',
        details: { termsVersion: SAVERS_TERMS_VERSION },
      });

      await setSites([]).expect(200);
      // With no sites no state needs a registration, so only the sites step is incomplete.
      expect((await activate().expect(400)).body.details).toEqual({ incompleteSteps: ['sites'] });
      await setSites([melbourne, sydney]).expect(200);
      await foodSafety([{ state: 'VIC', number: 'VIC-123' }]).expect(200); // NSW registration now missing
      expect((await activate().expect(400)).body.details).toEqual({ incompleteSteps: ['foodSafety'] });
      expect(await t.prisma.saversActivation.count({ where: { status: 'ACTIVE' } })).toBe(0);
    });

    it('activates: records terms version, user, time, IP, user agent and commission shown; audited', async () => {
      await completeAllSteps();
      expect((await getActivation().expect(200)).body.canActivate).toBe(true);

      const res = await activate().expect(200);
      expect(res.body).toMatchObject({ status: 'ACTIVE', acceptedTermsVersion: SAVERS_TERMS_VERSION, canActivate: false });
      recordFixture('business/activation.json', res.body, 'response200Active');

      const row = await t.prisma.saversActivation.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(row).toMatchObject({
        status: 'ACTIVE',
        termsVersion: SAVERS_TERMS_VERSION,
        commissionBpsShown: 2000,
        userAgent: 'SavefulBusiness/2.0',
      });
      expect(row.acceptedAt?.toISOString()).toBe(NOW.toISOString());
      expect(row.activatedAt?.toISOString()).toBe(NOW.toISOString());
      expect(row.ip).toBeTruthy();
      const audit = await t.prisma.auditLog.findMany({ where: { organisationId: orgId, area: AuditArea.SAVERS } });
      expect(audit.map((a) => a.action)).toEqual([ACTIVATION_AUDIT_ACTION.ACTIVATED]);

      // Again with the same terms: nothing new.
      await activate().expect(200);
      expect(await t.prisma.auditLog.count({ where: { organisationId: orgId, area: AuditArea.SAVERS } })).toBe(1);
    });

    it('a new terms version forces re-acceptance; the first activation date is kept', async () => {
      await completeAllSteps();
      await activate().expect(200);
      await t.prisma.saversActivation.update({ where: { organisationId: orgId }, data: { termsVersion: 'savers-business-2025-01' } });

      t.clock.at = new Date('2027-01-05T00:00:00Z');
      const stale = await getActivation().expect(200);
      expect(stale.body).toMatchObject({
        status: 'ACTIVE',
        termsVersion: SAVERS_TERMS_VERSION,
        acceptedTermsVersion: 'savers-business-2025-01',
        canActivate: true,
      });

      await activate().expect(200);
      const row = await t.prisma.saversActivation.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(row.termsVersion).toBe(SAVERS_TERMS_VERSION);
      expect(row.acceptedAt?.toISOString()).toBe('2027-01-05T00:00:00.000Z');
      expect(row.activatedAt?.toISOString()).toBe(NOW.toISOString());
      const actions = (await t.prisma.auditLog.findMany({ where: { organisationId: orgId }, orderBy: { id: 'asc' } })).map((a) => a.action);
      expect(actions).toEqual([ACTIVATION_AUDIT_ACTION.ACTIVATED, ACTIVATION_AUDIT_ACTION.TERMS_ACCEPTED]);
    });

    it('a suspended business cannot activate', async () => {
      await completeAllSteps();
      await t.prisma.saversActivation.update({ where: { organisationId: orgId }, data: { saversSuspendedAt: NOW, saversSuspendedReason: 'Review' } });
      expect((await getActivation().expect(200)).body).toMatchObject({ status: 'SUSPENDED', canActivate: false });
      await activate().expect(403);
    });

    it('the organisation commission override is the one shown and recorded', async () => {
      await t.prisma.orgFeeOverride.create({
        data: { organisationId: orgId, module: ModuleKey.SAVERS, feeType: 'COMMISSION', calc: 'FLAT_BPS', rateBps: 1500, effectiveFrom: new Date('2026-01-01T00:00:00Z'), reason: 'deal' },
      });
      const res = await getActivation().expect(200);
      expect(res.body.market.commissionBps).toBe(1500);
      expect(res.body.example.businessGetsMinor).toBe(808); // 950 × 85%
    });
  });

  describe('who may do what', () => {
    it('staff and the view-only admin read but cannot write; charities get 404', async () => {
      await getActivation(staff).expect(200);
      for (const res of [await foodSafety(undefined, staff), await setSites([melbourne], staff), await payoutLink('APP', staff), await activate(undefined, staff)]) {
        expect(res.status).toBe(403);
      }
      await getActivation(viewOnly).expect(200);
      for (const res of [await setSites([], viewOnly), await payoutLink('APP', viewOnly), await activate(undefined, viewOnly)]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('SAVERS_VIEW_ONLY');
      }
      await getActivation(charity).expect(404);
    });
  });

  describe('stripe-return redirect (public)', () => {
    beforeEach(async () => {
      await t.app.get(MarketSettingsService); // app is up
      const { RedisService } = await import('../../src/infra/redis/redis.service');
      await t.app.get(RedisService).deleteByPattern('savers:stripe-return:*');
    });

    it('302s to the app deep link or the portal page, with no auth', async () => {
      const app = await http().get('/api/v1/savers/activation/stripe-return?target=APP&result=RETURN').expect(302);
      expect(app.headers.location).toBe('savefulbusiness://savers/activation?result=RETURN');
      const portal = await http().get('/api/v1/savers/activation/stripe-return?target=PORTAL&result=REFRESH').expect(302);
      expect(portal.headers.location).toBe('https://portal.test/business/savers/activation?result=REFRESH');
      await http().get('/api/v1/savers/activation/stripe-return?target=EVIL&result=RETURN').expect(400);
      await http().get('/api/v1/savers/activation/stripe-return?target=APP&result=RETURN&next=https://evil.test').expect(400);
    });

    it('is rate limited per IP', async () => {
      for (let i = 0; i < 30; i++) await http().get('/api/v1/savers/activation/stripe-return?target=APP&result=RETURN').expect(302);
      await http().get('/api/v1/savers/activation/stripe-return?target=APP&result=RETURN').expect(429);
    });
  });

  describe('saved business payment method (CONTRACT B.10)', () => {
    const setup = (token = owner) => http().post('/api/v1/savers/business-payment-method/setup').set(as(token));
    const card = (pm: string, last4: string, orgIdOverride?: number, purpose = SAVERS_BUSINESS_PM_PURPOSE, customer?: string) =>
      webhook('PLATFORM', {
        id: `evt_seti_${pm}`,
        type: 'setup_intent.succeeded',
        data: {
          object: {
            id: `seti_${pm}`,
            object: 'setup_intent',
            customer,
            payment_method: pm,
            metadata: { organisationId: String(orgIdOverride ?? orgId), purpose },
          },
        },
      });

    it('setup → webhook → saved card; a new card replaces and detaches the old one; delete removes it', async () => {
      const res = await setup().expect(200);
      expect(res.body.clientSecret).toMatch(/^seti_fake_\d+_secret_fake$/);
      recordFixture('business/business-payment-method.json', res.body, 'setup200');
      const row = await t.prisma.businessPaymentMethod.findUniqueOrThrow({ where: { organisationId: orgId } });
      expect(row.providerCustomerId).toMatch(/^cus_fake_/);
      await setup().expect(200);
      expect(t.payments.customers.size).toBe(1); // same customer reused
      expect((await http().get('/api/v1/savers/business-payment-method').set(as(owner)).expect(200).expect('Content-Type', /json/)).text).toBe('null');

      t.payments.fakeAddCard({ paymentMethodId: 'pm_1', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 });
      await card('pm_1', '4242', undefined, undefined, row.providerCustomerId).expect(200);
      const saved = await http().get('/api/v1/savers/business-payment-method').set(as(owner)).expect(200);
      recordFixture('business/business-payment-method.json', saved.body, 'response200');
      expect(saved.body).toEqual({
        brand: 'visa',
        last4: '4242',
        expMonth: 12,
        expYear: 2030,
      });
      expect(t.payments.customers.get(row.providerCustomerId)?.defaultPaymentMethodId).toBe('pm_1');

      t.payments.fakeAddCard({ paymentMethodId: 'pm_2', brand: 'au_becs_debit', last4: '3456', expMonth: null, expYear: null });
      await card('pm_2', '3456', undefined, undefined, row.providerCustomerId).expect(200);
      expect(t.payments.cards.get('pm_1')?.detached).toBe(true);
      expect((await http().get('/api/v1/savers/business-payment-method').set(as(viewOnly)).expect(200).expect('Content-Type', /json/)).text).toBe('null');

      await http().delete('/api/v1/savers/business-payment-method').set(as(owner)).expect(204);
      expect(t.payments.cards.get('pm_2')?.detached).toBe(true);
      expect((await http().get('/api/v1/savers/business-payment-method').set(as(owner)).expect(200).expect('Content-Type', /json/)).text).toBe('null');
    });

    it('ignores intents for another purpose or another customer; only head office manages it', async () => {
      await setup().expect(200);
      t.payments.fakeAddCard({ paymentMethodId: 'pm_x', brand: 'visa', last4: '1111', expMonth: 1, expYear: 2031 });
      await card('pm_x', '1111', undefined, 'checkout', 'cus_fake_1').expect(200);
      await card('pm_y', '1111', undefined, undefined, 'cus_someone_else').expect(200);
      expect((await t.prisma.businessPaymentMethod.findUniqueOrThrow({ where: { organisationId: orgId } })).providerPaymentMethodId).toBeNull();

      await setup(staff).expect(403);
      expect((await setup(viewOnly).expect(403)).body.code).toBe('SAVERS_VIEW_ONLY');
      await http().get('/api/v1/savers/business-payment-method').set(as(staff)).expect(403);
    });
  });
});

function stepStates(steps: Record<string, { state: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, v.state]));
}


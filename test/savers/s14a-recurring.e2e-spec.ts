import { ModuleKey, OrgRole, SaversActivationStatus } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { RecurringGeneratorService } from '../../src/modules/savers/recurring/recurring-generator.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { createSaversApp, EnterpriseRole, OrgType, SaversTestApp, SiteRole } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne (AEDT, +11). Today's 16:00 window = 05:00Z. */
const NOW = new Date('2026-11-30T00:00:00Z');
const MEL_SITE = {
  marketCode: 'AU',
  latitude: -37.81,
  longitude: 144.96,
  timezone: 'Australia/Melbourne',
  postcode: '3000',
  collectionDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
  collectionStartTime: '15:00',
  collectionEndTime: '19:00',
  collectionInstructions: 'Front counter.',
};

const RULE = (siteId: number, over: Record<string, unknown> = {}) => ({
  siteId,
  kind: 'BAG',
  name: 'Bakery Bag',
  description: 'A mix of today’s bakery items.',
  categoryKey: 'BAKERY',
  foodType: 'READY_TO_EAT',
  allergens: ['GLUTEN'],
  mayContainAllergens: true,
  storage: 'AMBIENT',
  instructions: 'Collect at the front counter.',
  referencePriceMinor: 1800,
  saverPriceMinor: 600,
  quantityTotal: 5,
  foodDateType: 'BEST_BEFORE',
  foodDateOffsetDays: 1,
  daysOfWeek: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
  windowStartLocal: '16:00',
  windowEndLocal: '18:00',
  ...over,
});
const DECLARED = { autoPublish: true, declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION };

describe('S14a recurring listing rules (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let mel: number;
  let syd: number;
  let ownerId: number;
  let owner: string;
  let staffSyd: string;
  let viewOnly: string;
  let outsider: string;
  let charity: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createRule = (body: Record<string, unknown>, token = owner, key?: string) => {
    const req = http().post('/api/v1/savers/recurring-rules').set(as(token));
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  };
  const confirm = (id: string, token = owner) =>
    http().post(`/api/v1/savers/listings/${id}/confirm`).set(as(token)).send({ declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION });
  const generator = () => t.app.get(RecurringGeneratorService);
  const listingsOf = (ruleId: number) => t.prisma.saversListing.findMany({ where: { recurringRuleId: ruleId }, orderBy: { collectionStart: 'asc' } });
  const ruleRow = (publicId: string) => t.prisma.recurringListingRule.findUniqueOrThrow({ where: { publicId } });
  const pushes = () => t.notifier.sent.filter((n) => n.type === 'SAVERS_RECURRING_CONFIRM');

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.notifier.sent = [];
    t.listingsQueue.scheduled = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    const markets = t.app.get(MarketSettingsService);
    await markets.invalidateMarket('AU');

    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' })).id;
    mel = (await createSite(prisma, orgId, { name: 'Melbourne', ...MEL_SITE })).id;
    syd = (await createSite(prisma, orgId, { name: 'Sydney', ...MEL_SITE, timezone: 'Australia/Sydney', postcode: '2000' })).id;
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
    });
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId: mel } });
    await prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    ownerId = (await createUser(prisma)).id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
    const staff = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: staff.id, organisationId: orgId } });
    await prisma.siteAccess.create({ data: { userId: staff.id, siteId: syd, organisationId: orgId, siteRole: SiteRole.STAFF, grantedBy: ownerId } });
    staffSyd = t.token({ sub: staff.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: syd, siteRole: SiteRole.STAFF });

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: 'COMPLETE', scope: 'MULTI' },
      update: {},
    });
    const ent = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' });
    await prisma.orgSubscription.create({ data: { organisationId: ent.id, planId: plan.id, status: 'ACTIVE' } });
    const viewer = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: viewer.id, organisationId: ent.id, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN } });
    viewOnly = t.token({ sub: viewer.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN });
    const entOwner = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: entOwner.id, organisationId: ent.id, enterpriseRole: EnterpriseRole.SUPER_ADMIN } });
    outsider = t.token({ sub: entOwner.id, orgId: ent.id, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.SUPER_ADMIN });
    const charityOrg = await createOrganisation(prisma, { organizationType: OrgType.CHARITY_SINGLE });
    charity = t.token({ sub: (await createUser(prisma)).id, orgId: charityOrg.id, orgType: OrgType.CHARITY_SINGLE });
    await Promise.all([mel, syd].map((id) => markets.invalidateSite(id)));
  });

  it('create: today 16:00 is within 24 h, so its draft is generated at once and the business is asked to confirm', async () => {
    const res = await createRule(RULE(mel)).expect(201);
    expect(res.body).toMatchObject({
      siteId: mel,
      siteTimezone: 'Australia/Melbourne',
      kind: 'BAG',
      name: 'Bakery Bag',
      quantityTotal: 5,
      saverPriceMinor: 600,
      daysOfWeek: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      windowStartLocal: '16:00',
      windowEndLocal: '18:00',
      availableFromLocal: null,
      foodDateOffsetDays: 1,
      autoPublish: false,
      autoPublishBlocked: false,
      declarationRenewedAt: null,
      active: true,
      // Tuesday's draft is made 24 h ahead: Monday 16:00 local.
      nextOccurrence: { date: '2026-12-01', collectionStart: '2026-12-01T05:00:00.000Z', collectionEnd: '2026-12-01T07:00:00.000Z', generateAt: '2026-11-30T05:00:00.000Z' },
      lastOccurrence: { date: '2026-11-30', status: 'AWAITING_CONFIRMATION', reason: null },
    });
    const rule = await ruleRow(res.body.id);
    const [draft] = await listingsOf(rule.id);
    expect(draft).toMatchObject({
      status: 'DRAFT',
      collectionStart: new Date('2026-11-30T05:00:00Z'),
      collectionEnd: new Date('2026-11-30T07:00:00Z'),
      foodDate: new Date('2026-12-01'),
      quantityTotal: 5,
      createdByUserId: ownerId,
    });
    expect(res.body.lastOccurrence.listingId).toBe(draft.publicId);
    expect(pushes()).toEqual([{ type: 'SAVERS_RECURRING_CONFIRM', organisationId: orgId, listingId: draft.publicId, reason: 'CONFIRM', code: null }]);
    recordFixture('business/recurring-rules.json', { ...RULE('<siteId>' as unknown as number) }, 'request');
    recordFixture('business/recurring-rules.json', { ...res.body, id: '<ruleId>', siteId: '<siteId>', lastOccurrence: { ...res.body.lastOccurrence, listingId: '<listingId>' }, createdAt: '<iso>', updatedAt: '<iso>' }, 'response201');

    // The draft shows it is waiting (B09 Draft tab and B10).
    const listed = await http().get(`/api/v1/savers/listings?tab=DRAFT&siteId=${mel}`).set(as(owner)).expect(200);
    expect(listed.body.rows[0]).toMatchObject({ id: draft.publicId, awaitingConfirmation: true });
    const detail = await http().get(`/api/v1/savers/listings/${draft.publicId}`).set(as(owner)).expect(200);
    expect(detail.body).toMatchObject({ recurringRuleId: res.body.id, awaitingConfirmation: true, status: 'DRAFT' });

    // GET list and one.
    const list = await http().get('/api/v1/savers/recurring-rules').set(as(owner)).expect(200);
    expect(list.body.pagination).toEqual({ page: 1, pageSize: 25, total: 1, totalPages: 1 });
    expect(list.body.rows[0].id).toBe(res.body.id);
    await http().get(`/api/v1/savers/recurring-rules/${res.body.id}`).set(as(owner)).expect(200);
  });

  it('a rule keeps the business\'s own category name for its listings', async () => {
    const res = await createRule({ ...RULE(mel), categoryKey: 'OTHER', customCategory: 'Baby food' }).expect(201);
    expect(res.body.customCategory).toBe('Baby food');
    const [made] = await listingsOf((await ruleRow(res.body.id)).id);
    expect(made).toMatchObject({ categoryKey: 'OTHER', customCategory: 'Baby food' });
  });

  it('confirm publishes the draft (PUBLISH declaration by the confirming user); only recurring drafts can be confirmed', async () => {
    const rule = (await createRule(RULE(mel)).expect(201)).body;
    const [draft] = await listingsOf((await ruleRow(rule.id)).id);
    await http().post(`/api/v1/savers/listings/${draft.publicId}/confirm`).set(as(owner)).send({ declarationAccepted: false, termsVersion: SAVERS_TERMS_VERSION }).expect(400);
    const res = await confirm(draft.publicId).expect(200);
    expect(res.body).toMatchObject({ status: 'LIVE', awaitingConfirmation: false, recurringRuleId: rule.id });
    recordFixture('business/recurring-confirm.json', { declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION }, 'request');
    recordFixture('business/recurring-confirm.json', { ...res.body, id: '<listingId>', siteId: '<siteId>', recurringRuleId: '<ruleId>' }, 'response200');
    const decl = await t.prisma.listingDeclaration.findMany({ where: { listingId: draft.id } });
    expect(decl).toEqual([expect.objectContaining({ kind: 'PUBLISH', userId: ownerId })]);
    expect(await t.prisma.recurringListingOccurrence.findFirstOrThrow({ where: { listingId: draft.id } })).toMatchObject({ status: 'PUBLISHED' });
    expect(t.listingsQueue.scheduled).toHaveLength(1);

    await confirm(draft.publicId).expect(409);
    const plain = await http()
      .post('/api/v1/savers/listings')
      .set(as(owner))
      .send({ ...RULE(mel), daysOfWeek: undefined, windowStartLocal: undefined, windowEndLocal: undefined, foodDateOffsetDays: undefined, collectionStart: '2026-11-30T05:00:00Z', collectionEnd: '2026-11-30T07:00:00Z', foodDate: '2026-12-01' })
      .expect(201);
    await confirm(plain.body.id).expect(409);
  });

  it('generation timing: 24 h ahead, exactly once (job run twice and concurrently), never before', async () => {
    const rule = (await createRule(RULE(mel)).expect(201)).body;
    const id = (await ruleRow(rule.id)).id;
    expect(await listingsOf(id)).toHaveLength(1);

    t.clock.at = new Date('2026-11-30T04:59:00Z'); // Monday 15:59 local: Tuesday not due yet
    await generator().sweep();
    expect(await listingsOf(id)).toHaveLength(1);

    t.clock.at = new Date('2026-11-30T05:00:00Z'); // Monday 16:00 local
    await Promise.all([generator().sweep(), generator().sweep()]);
    await generator().sweep();
    const listings = await listingsOf(id);
    expect(listings.map((l) => l.collectionStart.toISOString())).toEqual(['2026-11-30T05:00:00.000Z', '2026-12-01T05:00:00.000Z']);
    expect(await t.prisma.recurringListingOccurrence.count({ where: { ruleId: id } })).toBe(2);
    expect(pushes()).toHaveLength(2);
    expect((await ruleRow(rule.id)).generateAt?.toISOString()).toBe('2026-12-01T05:00:00.000Z'); // Wednesday's
  });

  it('confirm-or-skip: a draft still unconfirmed when its window ends is removed and the occurrence SKIPPED', async () => {
    const rule = (await createRule(RULE(mel)).expect(201)).body;
    const id = (await ruleRow(rule.id)).id;
    const [monday] = await listingsOf(id);
    t.clock.at = new Date('2026-11-30T07:00:00Z'); // Monday 18:00 local: window over (Tuesday generated too)
    await generator().sweep();
    expect(await t.prisma.saversListing.findUnique({ where: { id: monday.id } })).toBeNull();
    expect(await t.prisma.recurringListingOccurrence.findUniqueOrThrow({ where: { ruleId_occurrenceDate: { ruleId: id, occurrenceDate: new Date('2026-11-30') } } })).toMatchObject({
      status: 'SKIPPED',
      reason: 'NOT_CONFIRMED',
      listingId: null,
    });
    await confirm(monday.publicId).expect(404);
    // Tuesday's confirmed in time stays published after its window.
    const [tuesday] = await listingsOf(id);
    await confirm(tuesday.publicId).expect(200);
    t.clock.at = new Date('2026-12-01T07:00:00Z');
    await generator().sweep();
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { id: tuesday.id } })).toMatchObject({ status: 'LIVE' });
    expect((await t.prisma.recurringListingOccurrence.findFirstOrThrow({ where: { listingId: tuesday.id } })).status).toBe('PUBLISHED');
  });

  it('autoPublish: published under the rule declaration (RECURRING) for 7 days, then blocked until renewed', async () => {
    const rule = (await createRule(RULE(mel, DECLARED)).expect(201)).body;
    const id = (await ruleRow(rule.id)).id;
    const [monday] = await listingsOf(id);
    expect(monday.status).toBe('LIVE');
    expect(pushes()).toHaveLength(0);
    expect(await t.prisma.listingDeclaration.findMany({ where: { listingId: monday.id } })).toEqual([
      expect.objectContaining({ kind: 'RECURRING', userId: ownerId, acceptedAt: NOW, termsVersion: SAVERS_TERMS_VERSION }),
    ]);
    expect(rule).toMatchObject({ autoPublish: true, autoPublishBlocked: false, declarationRenewedAt: NOW.toISOString(), declarationExpiresAt: '2026-12-07T00:00:00.000Z' });

    // Day 6 (Sunday 6 Dec 16:00 local generates Monday 7 Dec): still auto-published.
    t.clock.at = new Date('2026-12-06T05:00:00Z');
    await generator().sweep();
    expect((await listingsOf(id)).map((l) => l.status)).not.toContain('DRAFT');

    // Day 7+ (Monday 7 Dec 16:00 local generates Tuesday 8 Dec): blocked → draft + push to confirm and renew.
    t.clock.at = new Date('2026-12-07T05:00:00Z');
    await generator().sweep();
    const tuesday = (await listingsOf(id)).at(-1)!;
    expect(tuesday).toMatchObject({ status: 'DRAFT', collectionStart: new Date('2026-12-08T05:00:00Z') });
    expect(pushes()).toEqual([expect.objectContaining({ listingId: tuesday.publicId, reason: 'DECLARATION_EXPIRED' })]);
    const view = await http().get(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(owner)).expect(200);
    expect(view.body).toMatchObject({ autoPublishBlocked: true, lastOccurrence: { date: '2026-12-08', status: 'AWAITING_CONFIRMATION', reason: 'DECLARATION_EXPIRED' } });

    // Renew (PATCH with the declaration): the next one auto-publishes again.
    const renewed = await http()
      .patch(`/api/v1/savers/recurring-rules/${rule.id}`)
      .set(as(owner))
      .send({ declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION })
      .expect(200);
    expect(renewed.body).toMatchObject({ autoPublishBlocked: false, declarationRenewedAt: '2026-12-07T05:00:00.000Z' });
    t.clock.at = new Date('2026-12-08T05:00:00Z');
    await generator().sweep();
    expect((await listingsOf(id)).at(-1)).toMatchObject({ collectionStart: new Date('2026-12-09T05:00:00Z'), status: 'LIVE' });
  });

  it('autoPublish refused (sold-out tracked stock) falls back to confirm with the reason; a site that cannot sell is skipped silently', async () => {
    const product = await http()
      .post('/api/v1/savers/products')
      .set(as(owner))
      .send({ kind: 'BAG', scope: 'SITE', siteId: mel, name: 'Bakery Bag', description: 'Bread and pastries.', categoryKey: 'BAKERY', foodType: 'READY_TO_EAT', storage: 'AMBIENT', referencePriceMinor: 1800, saverPriceMinor: 600 })
      .expect(201);
    const productRow = await t.prisma.product.findUniqueOrThrow({ where: { publicId: product.body.id } });
    await t.prisma.stockBalance.create({ data: { productId: productRow.id, siteId: mel, onHandUnits: 2 } });
    const body = { siteId: mel, kind: 'BAG', productId: product.body.id, quantityTotal: 5, foodDateType: 'NOT_APPLICABLE', daysOfWeek: ['MON'], windowStartLocal: '16:00', windowEndLocal: '18:00', ...DECLARED };
    const rule = (await createRule(body).expect(201)).body;
    expect(rule).toMatchObject({ productId: product.body.id, name: 'Bakery Bag', referencePriceMinor: 1800, saverPriceMinor: 600 });
    expect(pushes()).toEqual([expect.objectContaining({ reason: 'AUTO_PUBLISH_FAILED', code: 'SAVERS_INSUFFICIENT_STOCK' })]);

    // Sydney is not selected for Savers: no draft, no push, the occurrence records why.
    t.notifier.sent = [];
    const syd1 = (await createRule(RULE(syd)).expect(201)).body;
    expect(syd1.lastOccurrence).toMatchObject({ status: 'SKIPPED', reason: 'SAVERS_NOT_ACTIVATED', listingId: null });
    expect(pushes()).toHaveLength(0);
  });

  it('DST: a Saturday/Sunday 16:00 rule stays at 16:00 local across the April 2027 change', async () => {
    t.clock.at = new Date('2027-04-01T00:00:00Z'); // Thursday 11:00 AEDT
    const rule = (await createRule(RULE(mel, { daysOfWeek: ['SAT', 'SUN'], foodDateType: 'NOT_APPLICABLE', foodDateOffsetDays: 0 })).expect(201)).body;
    expect(rule.nextOccurrence).toMatchObject({ date: '2027-04-03', generateAt: '2027-04-02T05:00:00.000Z' });
    const id = (await ruleRow(rule.id)).id;
    t.clock.at = new Date('2027-04-02T05:00:00Z');
    await generator().sweep();
    t.clock.at = new Date('2027-04-03T06:00:00Z'); // Saturday 17:00 AEDT = 24 h before Sunday 16:00 AEST
    await generator().sweep();
    expect((await listingsOf(id)).map((l) => [l.collectionStart.toISOString(), l.collectionEnd.toISOString()])).toEqual([
      ['2027-04-03T05:00:00.000Z', '2027-04-03T07:00:00.000Z'], // 16:00–18:00 AEDT (+11)
      ['2027-04-04T06:00:00.000Z', '2027-04-04T08:00:00.000Z'], // 16:00–18:00 AEST (+10)
    ]);
  });

  it('DST: and across the October 2026 change', async () => {
    t.clock.at = new Date('2026-10-01T00:00:00Z');
    const rule = (await createRule(RULE(mel, { daysOfWeek: ['SAT', 'SUN'], foodDateType: 'NOT_APPLICABLE', foodDateOffsetDays: 0 })).expect(201)).body;
    const id = (await ruleRow(rule.id)).id;
    for (const at of ['2026-10-02T06:00:00Z', '2026-10-03T05:00:00Z']) {
      t.clock.at = new Date(at);
      await generator().sweep();
    }
    expect((await listingsOf(id)).map((l) => l.collectionStart.toISOString())).toEqual(['2026-10-03T06:00:00.000Z', '2026-10-04T05:00:00.000Z']);
  });

  it('Idempotency-Key: same key and body → same rule; other body → 409', async () => {
    const key = '3f1c9c1e-8a51-4f5b-9a63-5d2b1f0c7e11';
    const a = await createRule(RULE(mel), owner, key).expect(201);
    const b = await createRule(RULE(mel), owner, key).expect(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await t.prisma.recurringListingRule.count()).toBe(1);
    expect(await t.prisma.saversListing.count()).toBe(1);
    const c = await createRule(RULE(mel, { quantityTotal: 6 }), owner, key).expect(409);
    expect(c.body.code).toBe('SAVERS_IDEMPOTENCY_CONFLICT');
    await createRule(RULE(mel), owner, 'not-a-uuid').expect(400);
  });

  it('PATCH changes later dates only; DELETE stops it and removes the waiting draft', async () => {
    const rule = (await createRule(RULE(mel)).expect(201)).body;
    const id = (await ruleRow(rule.id)).id;
    const patched = await http().patch(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(owner)).send({ quantityTotal: 8, daysOfWeek: ['WED'] }).expect(200);
    expect(patched.body).toMatchObject({ quantityTotal: 8, daysOfWeek: ['WED'], nextOccurrence: { date: '2026-12-02' } });
    expect((await listingsOf(id))[0].quantityTotal).toBe(5);
    await http().patch(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(owner)).send({ autoPublish: true }).expect(400);
    const off = await http().patch(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(owner)).send({ active: false }).expect(200);
    expect(off.body).toMatchObject({ active: false, nextOccurrence: null });

    await http().delete(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(owner)).expect(204);
    expect(await listingsOf(id)).toHaveLength(0);
    expect((await t.prisma.recurringListingOccurrence.findFirstOrThrow({ where: { ruleId: id } })).reason).toBe('RULE_DELETED');
    await http().get(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(owner)).expect(404);
    expect((await http().get('/api/v1/savers/recurring-rules').set(as(owner)).expect(200)).body.rows).toHaveLength(0);
  });

  it('security and validation', async () => {
    const rule = (await createRule(RULE(mel)).expect(201)).body;
    const [draft] = await listingsOf((await ruleRow(rule.id)).id);
    expect((await createRule(RULE(mel), viewOnly).expect(404)).body).toBeDefined(); // view-only of another org: site out of reach
    await createRule(RULE(mel), outsider).expect(404);
    await createRule(RULE(mel), staffSyd).expect(404);
    await createRule(RULE(mel), charity).expect(404);
    await http().get(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(outsider)).expect(404);
    await http().get(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(staffSyd)).expect(404);
    await http().patch(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(outsider)).send({ quantityTotal: 2 }).expect(404);
    await http().delete(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(outsider)).expect(404);
    await confirm(draft.publicId, outsider).expect(404);
    await http().post('/api/v1/savers/recurring-rules').send(RULE(mel)).expect(401);

    // View-only inside its own organisation → 403 on writes.
    const viewerInOrg = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: viewerInOrg.id, organisationId: orgId, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN } });
    const plan = await t.prisma.subscriptionPlan.findUniqueOrThrow({ where: { name: ENTERPRISE_PLAN_NAME } });
    await t.prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: 'ACTIVE' } });
    const vo = t.token({ sub: viewerInOrg.id, orgId, orgType: OrgType.BUSINESS_MULTI, enterpriseRole: EnterpriseRole.ENTERPRISE_ADMIN });
    expect((await createRule(RULE(mel), vo).expect(403)).body.code).toBe('SAVERS_VIEW_ONLY');
    await http().get(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(vo)).expect(200);
    expect((await http().delete(`/api/v1/savers/recurring-rules/${rule.id}`).set(as(vo)).expect(403)).body.code).toBe('SAVERS_VIEW_ONLY');
    expect((await confirm(draft.publicId, vo).expect(403)).body.code).toBe('SAVERS_VIEW_ONLY');

    for (const [over, code] of [
      [{ saverPriceMinor: 1800 }, 'SAVERS_INVALID_PRICE'],
      [{ quantityTotal: 0 }, 'SAVERS_INVALID_QUANTITY'],
      [{ availableFromLocal: '17:00' }, 'SAVERS_INVALID_WINDOW'],
      [{ foodDateType: 'USE_BY', foodDateOffsetDays: 0, foodDateTime: '17:00' }, 'SAVERS_WINDOW_AFTER_USE_BY'],
      [{ autoPublish: true }, 'SAVERS_DECLARATION_REQUIRED'],
      [{ ...DECLARED, termsVersion: 'old' }, 'SAVERS_TERMS_REQUIRED'],
      [{ daysOfWeek: [] }, undefined],
      [{ daysOfWeek: ['MONDAY'] }, undefined],
      [{ windowStartLocal: '4pm' }, undefined],
      [{ foodDateOffsetDays: 31 }, undefined],
      [{ quantityTotal: undefined }, undefined],
      [{ siteId: 999999 }, 'SAVERS_FORBIDDEN_SITE'],
    ] as [Record<string, unknown>, string | undefined][]) {
      const res = await createRule(RULE(mel, over));
      expect([400, 404]).toContain(res.status);
      if (code) expect(res.body.code).toBe(code);
    }
  });
});

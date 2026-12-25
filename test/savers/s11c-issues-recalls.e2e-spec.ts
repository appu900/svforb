/**
 * S11c over HTTP: customer issues (C12.2 + B24, R-ORD-33/34), the issue flag (R-ORD-35) and batch recalls by the
 * business and by Saveful (E20, R-ORD-36). Responses are written to the contract fixtures under savers:contract:write.
 */
import { randomUUID } from 'crypto';
import {
  BillingModule,
  ConsumerFlagReason,
  ModuleKey,
  OrgRole,
  OrgType,
  PlanScope,
  PlatformRole,
  SiteRole,
  RefundReason,
  SaversActivationStatus,
  SaversOrder,
  SubscriptionStatus,
  SupportIssueStatus,
} from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { ENTERPRISE_PLAN_NAME } from '../../src/modules/enterprise/enterprise.constants';
import { ErrorBodySchema, EVENT_DATA_SCHEMAS, IssueCreatedSchema, IssuePresignSchema } from '../../src/modules/internal-api/contract/internal-savers.contract';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { RedemptionService } from '../../src/modules/savers/collections/redemption.service';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { ISSUE_DETAILS_REMOVED } from '../../src/modules/savers/orders/anonymise.service';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne; the listing's window is 15:00–17:00 local (04:00–06:00Z). */
const NOW = new Date('2026-11-30T00:00:00Z');
const IN_WINDOW = new Date('2026-11-30T04:30:00Z');
/** collectionEnd 06:00Z + AU issueReportWindowHours 24 */
const WINDOW_CLOSES = new Date('2026-12-01T06:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const BUYER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';
const OTHER = 'usr_665f1c2ab3d4e5f6a7b8c9d1';
const THIRD = 'usr_665f1c2ab3d4e5f6a7b8c9d2';

describe('S11c issues, flags and recalls over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let ownerId: number;
  let owner: string;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const fails = (res: request.Response, statusCode: number, code?: string) => {
    expect(res.status).toBe(statusCode);
    if (code) expect(ErrorBodySchema.parse(res.body).code).toBe(code);
    return res.body as { details?: Record<string, unknown> };
  };
  const internal = (method: 'GET' | 'POST', path: string, body: unknown, consumer: string, key?: string) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = internalHeaders(method, path, raw, t.clock.now(), { consumer, consumerName: 'Sam' });
    if (key) headers['Idempotency-Key'] = key;
    const req = method === 'GET' ? http().get(path) : http().post(path);
    return raw ? req.set(headers).set('Content-Type', 'application/json').send(raw) : req.set(headers);
  };
  const paidOrder = async (listingId: string, consumer: string, quantity: number): Promise<SaversOrder> => {
    const body = { siteRef: `site_${siteId}`, lines: [{ listingId, quantity }], fulfilmentType: 'SELF_COLLECT', termsAccepted: true, saveCard: false, expectedTotalMinor: 600 * quantity };
    const res = (await internal('POST', '/api/v1/internal/savers/checkout', body, consumer, randomUUID()).expect(201)).body as { orderId: string };
    const pending = await t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
    t.payments.fakeSetPaymentStatus(pending.paymentIntentId!, 'succeeded');
    await internal('POST', `/api/v1/internal/savers/orders/${res.orderId}/payment-status`, undefined, consumer).expect(200);
    return t.prisma.saversOrder.findUniqueOrThrow({ where: { publicId: res.orderId } });
  };
  const bag = (quantityTotal = 10, batchNumber: string | null = null) =>
    insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal, batchNumber });
  const report = (orderId: string, consumer: string, body: Record<string, unknown> = {}) =>
    internal('POST', `/api/v1/internal/savers/orders/${orderId}/issues`, { reason: 'MISSING_ITEMS', details: 'Only two rolls in the bag.', ...body }, consumer);
  const outbox = (type: string) => t.prisma.outboxEvent.findMany({ where: { type }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  /** An activated business with Savers and (through its plan) Saveful Connect, selling at one Melbourne site. */
  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    t.payments.fakeReset();
    t.notifier.sent = [];
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'site_modules', 'org_modules', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    await t.app.get(MarketSettingsService).invalidateMarket('AU');

    const plan = await prisma.subscriptionPlan.upsert({
      where: { name: ENTERPRISE_PLAN_NAME },
      create: { name: ENTERPRISE_PLAN_NAME, displayName: 'Enterprise', module: BillingModule.COMPLETE, scope: PlanScope.MULTI },
      update: { module: BillingModule.COMPLETE },
    });
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Local Bakery', region: 'AU' })).id;
    await prisma.orgSubscription.create({ data: { organisationId: orgId, planId: plan.id, status: SubscriptionStatus.ACTIVE } });
    siteId = (
      await createSite(prisma, orgId, {
        name: 'South Yarra',
        marketCode: 'AU',
        timezone: 'Australia/Melbourne',
        latitude: HERE.lat,
        longitude: HERE.lng,
        address: '1 Chapel St, South Yarra VIC',
        postcode: '3141',
      })
    ).id;
    // Site ids restart at 1 after the truncate: drop a site → market answer another spec file cached (60 s).
    await t.app.get(MarketSettingsService).invalidateSite(siteId);
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
    });
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    await prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    const ownerUser = await createUser(prisma);
    ownerId = ownerUser.id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
  });

  it('C12.2 → B24: report with a photo, one open issue per order, reply, accept a proposed refund (R-ORD-33/34)', async () => {
    const listing = await bag(10);
    const order = await paidOrder(listing.publicId, BUYER, 2);

    const presign = await internal('POST', '/api/v1/internal/savers/uploads/presign', { contentType: 'image/jpeg' }, BUYER).expect(200);
    expect(presign.body.uploadId).toMatch(/^savers\/issues\/[0-9a-f]{32}\/.+\.jpg$/);
    IssuePresignSchema.parse(presign.body);
    recordFixture('internal/uploads-presign.json', presign.body, 'response200');
    await internal('POST', '/api/v1/internal/savers/uploads/presign', { contentType: 'application/pdf' }, BUYER).expect(400);

    // Someone else's upload, or someone else's order, is refused.
    const foreign = (await internal('POST', '/api/v1/internal/savers/uploads/presign', { contentType: 'image/png' }, OTHER).expect(200)).body.uploadId as string;
    await report(order.publicId, BUYER, { photoUploadIds: [foreign] }).expect(400);
    await report(order.publicId, OTHER).expect(404);
    await report(order.publicId, BUYER, { reason: 'BROKEN' }).expect(400);
    await report(order.publicId, BUYER, { details: '   ' }).expect(400);

    const created = await report(order.publicId, BUYER, { photoUploadIds: [presign.body.uploadId] }).expect(200);
    expect(created.body).toEqual({ id: expect.any(String), orderId: order.publicId, status: 'OPEN', reason: 'MISSING_ITEMS', reportedAt: NOW.toISOString() });
    IssueCreatedSchema.parse(created.body);
    recordFixture('internal/issues-create.json', created.body, 'response200');
    // A repeat while it is open returns the same issue; nothing new is sent.
    expect((await report(order.publicId, BUYER, { reason: 'OTHER' }).expect(200)).body.id).toBe(created.body.id);
    expect(t.notifier.sent.filter((n) => n.type === 'SAVERS_ISSUE_RAISED')).toEqual([{ type: 'SAVERS_ISSUE_RAISED', organisationId: orgId, orderId: order.publicId }]);
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: order.id } })).issueState).toBe('OPEN');
    const detail = await internal('GET', `/api/v1/internal/savers/orders/${order.publicId}`, undefined, BUYER).expect(200);
    expect(detail.body.consumerStatusLabel).toBe('ISSUE_REPORTED');

    const list = await http().get('/api/v1/savers/issues?status=OPEN').set(as(owner)).expect(200);
    expect(list.body.pagination).toEqual({ page: 1, pageSize: 25, total: 1, totalPages: 1 });
    expect(list.body.rows[0]).toEqual({
      id: created.body.id,
      orderId: order.publicId,
      orderShortRef: `#${order.reference.slice(-4)}`,
      siteId,
      lines: [{ name: 'Bakery Bag', quantity: 2 }],
      reason: 'MISSING_ITEMS',
      details: 'Only two rolls in the bag.',
      photoUrls: [expect.stringContaining(`${presign.body.uploadId}?X-Amz-Signature=`)],
      reportedAt: NOW.toISOString(),
      proposedRefundMinor: null,
      proposedRefundPercent: null,
      currency: 'AUD',
      status: 'OPEN',
      businessReply: null,
      businessRepliedAt: null,
      businessAcceptedAt: null,
      outcome: null,
      refundMinor: null,
      resolvedAt: null,
    });
    expect(JSON.stringify(list.body)).not.toContain(BUYER);
    recordFixture('business/issues-list.json', list.body, 'response200');
    expect((await http().get('/api/v1/savers/issues?status=RESOLVED').set(as(owner)).expect(200)).body.rows).toEqual([]);

    // Accept before Saveful proposes anything: 409.
    fails(await http().post(`/api/v1/savers/issues/${created.body.id}/accept-refund`).set(as(owner)), 409, 'SAVERS_ISSUE_NOT_ACTIONABLE');
    const replied = await http().post(`/api/v1/savers/issues/${created.body.id}/reply`).set(as(owner)).send({ message: 'Sorry, we will check the packing.' }).expect(200);
    expect(replied.body).toMatchObject({ status: 'AWAITING_ADMIN', businessReply: 'Sorry, we will check the packing.', businessRepliedAt: NOW.toISOString() });
    recordFixture('business/issue-reply.json', replied.body, 'response200');
    fails(await http().post(`/api/v1/savers/issues/${created.body.id}/reply`).set(as(owner)).send({ message: 'Again' }), 409, 'SAVERS_ISSUE_NOT_ACTIONABLE');

    // Saveful proposes a 50% refund (PB2c writes this): the business accepts it once.
    await t.prisma.supportIssue.update({ where: { publicId: created.body.id }, data: { status: SupportIssueStatus.AWAITING_BUSINESS, proposedRefundMinor: 600, proposedAt: NOW } });
    const accepted = await http().post(`/api/v1/savers/issues/${created.body.id}/accept-refund`).set(as(owner)).expect(200);
    expect(accepted.body).toMatchObject({ status: 'AWAITING_ADMIN', proposedRefundMinor: 600, businessAcceptedAt: NOW.toISOString() });
    recordFixture('business/issue-accept-refund.json', accepted.body, 'response200');
    expect((await http().post(`/api/v1/savers/issues/${created.body.id}/accept-refund`).set(as(owner)).expect(200)).body).toEqual(accepted.body);

    const events = await outbox('savers.issue.updated');
    expect(events.map((e) => (e.payload as { data: unknown }).data)).toEqual([
      { issueId: created.body.id, orderId: order.publicId, purchaserRef: BUYER, status: 'AWAITING_ADMIN' },
      { issueId: created.body.id, orderId: order.publicId, purchaserRef: BUYER, status: 'AWAITING_ADMIN' },
    ]);
    for (const e of events) EVENT_DATA_SCHEMAS['savers.issue.updated'].parse((e.payload as { data: unknown }).data);
    recordFixture('events/savers.issue.updated.json', events[0].payload);

    // Another organisation's user sees nothing and cannot act.
    const otherOrg = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Other Cafe', region: 'AU' })).id;
    const stranger = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: stranger.id, organisationId: otherOrg, orgRole: OrgRole.SUPER_ADMIN } });
    const strangerToken = t.token({ sub: stranger.id, orgId: otherOrg, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN });
    expect((await http().get('/api/v1/savers/issues').set(as(strangerToken)).expect(200)).body.rows).toEqual([]);
    await http().post(`/api/v1/savers/issues/${created.body.id}/reply`).set(as(strangerToken)).send({ message: 'x' }).expect(404);
  });

  it('issue window: open until collectionEnd + issueReportWindowHours (24 h), then SAVERS_ISSUE_WINDOW_CLOSED', async () => {
    const listing = await bag(10);
    const first = await paidOrder(listing.publicId, BUYER, 1);
    const second = await paidOrder(listing.publicId, OTHER, 1);
    t.clock.at = WINDOW_CLOSES;
    await report(first.publicId, BUYER).expect(200);
    t.clock.at = new Date(WINDOW_CLOSES.getTime() + 1);
    expect(fails(await report(second.publicId, OTHER), 409, 'SAVERS_ISSUE_WINDOW_CLOSED').details).toEqual({ closedAt: WINDOW_CLOSES.toISOString() });
    // The one already open is still returned.
    await report(first.publicId, BUYER).expect(200);
  });

  it('flag threshold (R-ORD-35): the third issue in flagWindowDays opens one ISSUES flag; none before', async () => {
    const listing = await bag(10);
    const orders = [await paidOrder(listing.publicId, THIRD, 1), await paidOrder(listing.publicId, THIRD, 1), await paidOrder(listing.publicId, THIRD, 1)];
    await report(orders[0].publicId, THIRD).expect(200);
    await report(orders[1].publicId, THIRD).expect(200);
    expect(await t.prisma.consumerFlag.count()).toBe(0);
    await report(orders[2].publicId, THIRD).expect(200);
    const flags = await t.prisma.consumerFlag.findMany();
    expect(flags).toEqual([expect.objectContaining({ reason: ConsumerFlagReason.ISSUES, count: 3, status: 'OPEN', reviewedAt: null })]);
  });

  it('E20 recall batch L2391 by the business, then by Saveful (R-ORD-36)', async () => {
    const recalled = await bag(10, 'L2391');
    const other = await bag(10, 'L9999');
    const waiting = await paidOrder(recalled.publicId, BUYER, 2);
    const collected = await paidOrder(recalled.publicId, OTHER, 1);
    const unrelated = await paidOrder(other.publicId, THIRD, 1);
    t.clock.at = IN_WINDOW;
    await t.app.get(RedemptionService).redeem(collected.publicId, { type: 'BUSINESS_USER', userId: ownerId, siteId }, randomUUID());

    const body = { batchNumber: 'L2391', reason: 'Undeclared sesame', instructions: 'Do not eat. Return it to the shop for a refund.' };
    fails(await http().post('/api/v1/savers/recalls').set(as(owner)).send({ ...body, reason: '  ' }), 400, 'SAVERS_REASON_REQUIRED');
    await http().post('/api/v1/savers/recalls').set(as(owner)).send({ ...body, productId: 'nope' }).expect(404);
    await http().post('/api/v1/savers/recalls').set(as(owner)).send({ ...body, instructions: '  ' }).expect(400);
    const res = await http().post('/api/v1/savers/recalls').set(as(owner)).send(body).expect(200);
    expect(res.body).toEqual({ recallId: expect.any(String), affectedOrders: 2, removedListings: 1, cancelledOrders: 1 });
    recordFixture('business/recall.json', res.body, 'response200');

    expect((await t.prisma.saversListing.findUniqueOrThrow({ where: { id: recalled.id } })).status).toBe('REMOVED');
    expect((await t.prisma.saversListing.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('LIVE');
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('CANCELLED_BY_BUSINESS');
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: collected.id } })).status).toBe('COLLECTED');
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: unrelated.id } })).status).toBe('AWAITING_COLLECTION');
    expect(await t.prisma.refund.findMany({ where: { orderId: waiting.id }, select: { reason: true, amountMinor: true } })).toEqual([
      { reason: RefundReason.RECALL, amountMinor: 1200 },
    ]);
    const [issued] = await outbox('savers.recall.issued');
    expect((issued.payload as { data: unknown }).data).toEqual({
      recallId: res.body.recallId,
      orderIds: [waiting.publicId, collected.publicId],
      purchaserRefs: [BUYER, OTHER],
      productName: 'Bakery Bag',
      reason: 'Undeclared sesame',
      instructions: 'Do not eat. Return it to the shop for a refund.',
      businessName: 'Local Bakery',
    });
    EVENT_DATA_SCHEMAS['savers.recall.issued'].parse((issued.payload as { data: unknown }).data);
    recordFixture('events/savers.recall.issued.json', issued.payload);
    expect(await t.prisma.auditLog.count({ where: { organisationId: orgId, action: 'SAVERS_RECALL_ISSUED' } })).toBe(1);

    // Saveful: platform admins only, any organisation; the cancelled order is no longer counted.
    await http().post('/api/v1/admin/savers/recalls').set(as(owner)).send({ ...body, organisationId: orgId }).expect(403);
    const adminUser = await createUser(t.prisma, { platformRole: PlatformRole.PLATFORM_ADMIN, firstName: 'Sam', lastName: 'Saveful' });
    const admin = t.token({ sub: adminUser.id, platformRole: PlatformRole.PLATFORM_ADMIN });
    await http().post('/api/v1/admin/savers/recalls').set(as(admin)).send({ ...body, organisationId: 999999 }).expect(404);
    const again = await http().post('/api/v1/admin/savers/recalls').set(as(admin)).send({ ...body, organisationId: orgId }).expect(200);
    expect(again.body).toEqual({ recallId: expect.any(String), affectedOrders: 1, removedListings: 0, cancelledOrders: 0 });
    recordFixture('admin/recall.json', again.body, 'response200');
    expect(await t.prisma.saversRecall.findMany({ orderBy: { id: 'asc' }, select: { initiatedBy: true, affectedOrderCount: true } })).toEqual([
      { initiatedBy: 'BUSINESS', affectedOrderCount: 2 },
      { initiatedBy: 'ADMIN', affectedOrderCount: 1 },
    ]);
    expect(await t.prisma.auditLog.count({ where: { organisationId: orgId, action: 'SAVERS_RECALL_ISSUED_BY_SAVEFUL' } })).toBe(1);
  });

  it('who (SPEC §2): SITE_ADMIN answers issues and recalls at its site; staff 403; another site 404', async () => {
    const listing = await bag(10, 'B1');
    const order = await paidOrder(listing.publicId, BUYER, 1);
    const issue = (await report(order.publicId, BUYER).expect(200)).body.id as string;
    const site2 = (await createSite(t.prisma, orgId, { name: 'Richmond', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng, address: '2 Swan St', postcode: '3121' })).id;
    const mk = async (site: number, siteRole: SiteRole) => {
      const u = await createUser(t.prisma);
      await t.prisma.orgMemeberShip.create({ data: { userId: u.id, organisationId: orgId } });
      await t.prisma.siteAccess.create({ data: { userId: u.id, siteId: site, organisationId: orgId, siteRole, grantedBy: ownerId } });
      return t.token({ sub: u.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId: site, siteRole });
    };
    const staff = await mk(siteId, SiteRole.STAFF);
    const siteAdmin = await mk(siteId, SiteRole.SITE_ADMIN);
    const otherAdmin = await mk(site2, SiteRole.SITE_ADMIN);
    const recall = { batchNumber: 'B1', reason: 'Mislabelled', instructions: 'Do not eat.' };

    await http().get('/api/v1/savers/issues').set(as(staff)).expect(403);
    await http().post(`/api/v1/savers/issues/${issue}/reply`).set(as(staff)).send({ message: 'Hi' }).expect(403);
    await http().post('/api/v1/savers/recalls').set(as(staff)).send(recall).expect(403);
    expect((await http().get('/api/v1/savers/issues').set(as(otherAdmin)).expect(200)).body.rows).toEqual([]);
    await http().post(`/api/v1/savers/issues/${issue}/reply`).set(as(otherAdmin)).send({ message: 'Hi' }).expect(404);
    // Another site's admin recalls at its own site only: nothing of this site changes.
    expect((await http().post('/api/v1/savers/recalls').set(as(otherAdmin)).send(recall).expect(200)).body).toMatchObject({ affectedOrders: 0, removedListings: 0 });

    expect((await http().get('/api/v1/savers/issues').set(as(siteAdmin)).expect(200)).body.rows).toHaveLength(1);
    await http().post(`/api/v1/savers/issues/${issue}/reply`).set(as(siteAdmin)).send({ message: 'Checking.' }).expect(200);
    expect((await http().post('/api/v1/savers/recalls').set(as(siteAdmin)).send(recall).expect(200)).body).toMatchObject({ affectedOrders: 1, removedListings: 1, cancelledOrders: 1 });
  });
  it('account deletion: the issue keeps reason, status and reply; the customer text and photos go (S3 objects deleted)', async () => {
    const listing = await bag(10);
    const order = await paidOrder(listing.publicId, BUYER, 1);
    const upload = (await internal('POST', '/api/v1/internal/savers/uploads/presign', { contentType: 'image/jpeg' }, BUYER).expect(200)).body.uploadId as string;
    const created = await report(order.publicId, BUYER, { details: 'My name is Sam Smith, call 0400 000 000', photoUploadIds: [upload] }).expect(200);
    t.s3.deleted = [];

    // A failed S3 delete never blocks the deletion; the key is logged for removal by hand.
    t.s3.deleteFails = true;
    const first = await internal('POST', '/api/v1/internal/savers/consumers/anonymise', undefined, BUYER).expect(200);
    t.s3.deleteFails = false;
    const issue = await t.prisma.supportIssue.findUniqueOrThrow({ where: { publicId: created.body.id } });
    expect(issue).toMatchObject({ reason: 'MISSING_ITEMS', status: 'OPEN', details: ISSUE_DETAILS_REMOVED, photoKeys: [] });
    // The business still sees the issue, without the customer's words.
    const list = await http().get('/api/v1/savers/issues?status=OPEN').set(as(owner)).expect(200);
    expect(list.body.rows[0]).toMatchObject({ id: created.body.id, details: ISSUE_DETAILS_REMOVED, photoUrls: [] });

    // A repeat changes nothing and deletes nothing more.
    const again = await internal('POST', '/api/v1/internal/savers/consumers/anonymise', undefined, BUYER).expect(200);
    expect(again.body).toEqual(first.body);
    expect(t.s3.deleted).toEqual([]);

    // With S3 working, a second account's photos are deleted.
    const other = await paidOrder(listing.publicId, OTHER, 1);
    const otherUpload = (await internal('POST', '/api/v1/internal/savers/uploads/presign', { contentType: 'image/png' }, OTHER).expect(200)).body.uploadId as string;
    await report(other.publicId, OTHER, { photoUploadIds: [otherUpload] }).expect(200);
    await internal('POST', '/api/v1/internal/savers/consumers/anonymise', undefined, OTHER).expect(200);
    expect(t.s3.deleted).toEqual([otherUpload]);
  });
});

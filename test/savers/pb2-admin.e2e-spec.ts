/**
 * PB2 over HTTP against the local test DB: Saveful admin APIs for Savers (CONTRACT §E). Platform admin only; every
 * write needs a 3–500 character reason (SAVERS_REASON_REQUIRED) and leaves exactly one audit row, written in the same
 * transaction (a failed action leaves none). Suspend pauses listings and blocks publishing; D05 settings are new
 * effective-dated versions with a $10 preview and a history; orders cancel/refund within what is left; issues
 * propose/resolve; flags review. No consumer contact details in any response.
 */
import { randomUUID } from 'crypto';
import {
  ConsumerFlagReason,
  FoodDateType,
  FulfilmentType,
  ModuleKey,
  OrderPayoutState,
  OrgRole,
  PauseReason,
  PlatformRole,
  SaversActivationStatus,
  SaversListing,
  SaversOrderStatus,
  SupportIssueStatus,
} from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, OrgType, SaversTestApp } from './utils/savers-app';

/** Monday 30 Nov 2026, 11:00 in Melbourne (AEDT, +11). */
const NOW = new Date('2026-11-30T00:00:00Z');
const MEL = { marketCode: 'AU', latitude: -37.81, longitude: 144.96, timezone: 'Australia/Melbourne', postcode: '3000' };
const REASON = { reason: 'Confirmed with the business' };

describe('PB2 Saveful admin APIs for Savers over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let ownerId: number;
  let owner: string;
  let admin: string;
  let adminId: number;
  let refSeq = 0;
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (path: string, token = admin) => http().get(`/api/v1${path}`).set(as(token));
  const post = (path: string, body: Record<string, unknown> = REASON, token = admin) => http().post(`/api/v1${path}`).set(as(token)).send(body);
  const audits = (action?: string) => t.prisma.auditLog.findMany({ where: action ? { action } : {}, orderBy: { id: 'asc' } });

  const listing = (over: Partial<Parameters<typeof insertListing>[1]> = {}) =>
    insertListing(t.prisma, { organisationId: orgId, siteId, lat: MEL.latitude, lng: MEL.longitude, ...over });

  const order = async (l: SaversListing, over: { status?: SaversOrderStatus; quantity?: number; payoutState?: OrderPayoutState } = {}) => {
    const q = over.quantity ?? 1;
    const consumer = await t.prisma.consumer.create({ data: { consumerRef: `usr_${randomUUID().replace(/-/g, '').slice(0, 24)}` } });
    await t.prisma.saversListing.update({ where: { id: l.id }, data: { quantitySold: { increment: q } } });
    return t.prisma.saversOrder.create({
      data: {
        reference: `SV-${String(++refSeq).padStart(6, '0')}`,
        organisationId: l.organisationId,
        siteId: l.siteId,
        purchaserId: consumer.id,
        status: over.status ?? SaversOrderStatus.AWAITING_COLLECTION,
        fulfilmentType: FulfilmentType.SELF_COLLECT,
        payoutState: over.payoutState ?? OrderPayoutState.NOT_DUE,
        currency: 'AUD',
        grossMinor: l.saverPriceMinor * q,
        taxMinor: 0,
        savingMinor: (l.referencePriceMinor - l.saverPriceMinor) * q,
        feeMinor: 30,
        commissionBps: 2000,
        donationEnabled: true,
        donationShareBps: 1000,
        donationRecipientName: 'Thankful for Farmers',
        cancellationCutoffMinutes: 60,
        noShowGraceMinutes: 15,
        taxRateBps: 1000,
        gstRegistered: true,
        termsVersion: 'test',
        paymentIntentId: `pi_${randomUUID()}`,
        collectionStart: l.collectionStart,
        collectionEnd: l.collectionEnd,
        idempotencyKey: randomUUID(),
        idempotencyBodyHash: 'test',
        reservationExpiresAt: l.collectionStart,
        lines: {
          create: [
            {
              listingId: l.id,
              productId: null,
              name: l.name,
              kind: l.kind,
              foodType: l.foodType,
              categoryKey: l.categoryKey,
              quantity: q,
              unitPriceMinor: l.saverPriceMinor,
              referencePriceMinor: l.referencePriceMinor,
              foodDateType: FoodDateType.BEST_BEFORE,
            },
          ],
        },
      },
    });
  };

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    process.env.SAVERS_ENABLED = 'true';
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    await t.app.get(MarketSettingsService).invalidateMarket('AU');
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'The Coffee Co.', region: 'AU' })).id;
    siteId = (await createSite(prisma, orgId, { name: 'Melbourne', ...MEL })).id;
    await t.app.get(MarketSettingsService).invalidateSite(siteId);
    await prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
    });
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    await prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_ready', country: 'AU', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
    });
    const u = await createUser(prisma);
    ownerId = u.id;
    await prisma.orgMemeberShip.create({ data: { userId: ownerId, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerId, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
    const a = await createUser(prisma, { platformRole: PlatformRole.PLATFORM_ADMIN, firstName: 'Sam', lastName: 'Saveful' });
    adminId = a.id;
    admin = t.token({ sub: a.id, platformRole: PlatformRole.PLATFORM_ADMIN });
  });

  it('non-admins get 403 on every route; every write without a 3–500 character reason gets 400 SAVERS_REASON_REQUIRED', async () => {
    const l = await listing();
    const o = await order(l);
    const issue = await t.prisma.supportIssue.create({ data: { orderId: o.id, consumerId: o.purchaserId, organisationId: orgId, siteId, reason: 'MISSING_ITEMS', details: 'No roll' } });
    const flag = await t.prisma.consumerFlag.create({ data: { consumerId: o.purchaserId, reason: ConsumerFlagReason.NO_SHOWS, count: 3 } });
    const reads = ['/admin/savers/overview', '/admin/savers/businesses', '/admin/savers/listings', '/admin/savers/markets', '/admin/savers/markets/AU', '/admin/savers/markets/AU/history', '/admin/savers/orders', `/admin/savers/orders/${o.publicId}`, '/admin/savers/issues', '/admin/savers/flags'];
    const writes: [string, Record<string, unknown>][] = [
      [`/admin/savers/businesses/${orgId}/suspend`, {}],
      [`/admin/savers/businesses/${orgId}/unsuspend`, {}],
      [`/admin/savers/listings/${l.publicId}/remove`, {}],
      ['/admin/savers/markets/AU/settings', { effectiveFrom: '2026-12-05', commissionBps: 2100 }],
      [`/admin/savers/orders/${o.publicId}/cancel`, {}],
      [`/admin/savers/orders/${o.publicId}/refund`, { amountMinor: 100, businessCaused: false }],
      [`/admin/savers/issues/${issue.publicId}/propose`, { refundMinor: 100 }],
      [`/admin/savers/issues/${issue.publicId}/resolve`, { resolution: 'NO_REFUND', businessCaused: false }],
      [`/admin/savers/flags/${flag.id}/review`, {}],
    ];
    for (const path of reads) await get(path, owner).expect(403);
    for (const [path, body] of writes) await post(path, { ...body, ...REASON }, owner).expect(403);
    await http().get('/api/v1/admin/savers/overview').expect(401);
    for (const [path, body] of writes) {
      for (const reason of [undefined, '  ', 'ok', 'x'.repeat(501)]) {
        const key = path.endsWith('/review') ? 'note' : 'reason';
        const res = await post(path, { ...body, ...(reason === undefined ? {} : { [key]: reason }) }).expect(400);
        expect(res.body.code).toBe('SAVERS_REASON_REQUIRED');
      }
    }
    expect(await audits()).toEqual([]);
    for (const path of reads) await get(path).expect(200);
    process.env.SAVERS_ENABLED = 'false';
    await get('/admin/savers/overview').expect(404);
  });

  it('suspend pauses listings and blocks publish; unsuspend resumes what Saveful paused; one audit row each', async () => {
    const live = await listing({ name: 'Live Bag' });
    const businessPaused = await listing({ name: 'Paused Bag', status: 'PAUSED', pausedReason: PauseReason.BUSINESS });
    const o = await order(live);
    const res = (await post(`/admin/savers/businesses/${orgId}/suspend`).expect(200)).body;
    expect(res).toMatchObject({ orgId, name: 'The Coffee Co.', status: 'SUSPENDED', suspendedReason: REASON.reason, listingsChanged: 2, liveListings: 0, sites: 1 });
    recordFixture('admin/business-suspend.json', { ...res, suspendedAt: '<iso>', activatedAt: '<iso>' }, 'response200');
    for (const l of [live, businessPaused]) {
      expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ status: 'PAUSED', pausedReason: 'ADMIN_SUSPENDED' });
    }
    // Paid orders stay valid.
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('AWAITING_COLLECTION');
    const [a] = await audits();
    expect(a).toMatchObject({ organisationId: orgId, area: 'SAVERS', action: 'savers.business.suspended', actorUserId: adminId, actorName: 'Sam Saveful' });
    expect(a.newValue).toMatchObject({ reason: REASON.reason });
    // A second suspend changes nothing and is not audited again.
    expect((await post(`/admin/savers/businesses/${orgId}/suspend`).expect(200)).body.listingsChanged).toBe(0);
    expect(await audits()).toHaveLength(1);
    expect((await get('/admin/savers/businesses?status=SUSPENDED').expect(200)).body.rows.map((r: { orgId: number }) => r.orgId)).toEqual([orgId]);
    expect((await get('/admin/savers/businesses?status=ACTIVE').expect(200)).body.rows).toEqual([]);

    // The business cannot resume or publish while suspended.
    await http().post(`/api/v1/savers/listings/${live.publicId}/resume`).set(as(owner)).send({}).expect(403);
    const draft = await listing({ name: 'New Draft', status: 'DRAFT', publishedAt: null, firstLiveAt: null });
    const pub = await http().post(`/api/v1/savers/listings/${draft.publicId}/publish`).set(as(owner)).send({ declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION });
    expect(pub.status).toBe(403);
    expect(pub.body.code).toBe('SAVERS_NOT_ACTIVATED');

    const un = (await post(`/admin/savers/businesses/${orgId}/unsuspend`).expect(200)).body;
    expect(un).toMatchObject({ status: 'ACTIVE', suspendedAt: null, listingsChanged: 2 });
    // Both resume (a business pause was upgraded, so the business's own pause is lifted too — documented).
    expect((await t.prisma.saversListing.findUniqueOrThrow({ where: { id: live.id } })).status).toBe('LIVE');
    expect((await audits('savers.business.unsuspended')).length).toBe(1);
    await post('/admin/savers/businesses/999999/suspend').expect(404);
  });

  it('remove a listing: REMOVED, its open order cancelled by ADMIN with a refund; a failed remove leaves no audit', async () => {
    const l = await listing({ quantityTotal: 5 });
    const o = await order(l, { quantity: 2 });
    const res = (await post(`/admin/savers/listings/${l.publicId}/remove`, { ...REASON, businessCaused: true }).expect(200)).body;
    expect(res).toMatchObject({ cancelledOrders: 1, listing: { id: l.publicId, status: 'REMOVED', organisationName: 'The Coffee Co.', siteName: 'Melbourne' } });
    recordFixture('admin/listing-remove.json', res.listing ? { ...res, listing: { ...res.listing, id: '<listingId>', collectionStart: '<iso>', collectionEnd: '<iso>', createdAt: '<iso>' } } : res, 'response200');
    const after = await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id }, include: { refunds: true } });
    expect(after.status).toBe('CANCELLED_BY_ADMIN');
    expect(after.refunds).toEqual([expect.objectContaining({ amountMinor: o.grossMinor, businessCaused: true })]);
    expect(await audits('savers.listing.removed')).toHaveLength(1);

    const ended = await listing({ status: 'ENDED' });
    await post(`/admin/savers/listings/${ended.publicId}/remove`).expect(409);
    await post('/admin/savers/listings/cunknownunknownunknown00/remove').expect(404);
    expect(await audits()).toHaveLength(1);
    expect((await get(`/admin/savers/listings?status=REMOVED`).expect(200)).body.rows.map((r: { id: string }) => r.id)).toEqual([l.publicId]);
    expect((await get(`/admin/savers/listings?q=coffee`).expect(200)).body.pagination.total).toBe(2);
  });

  it('D05 markets: new versions only, from tomorrow (market tz), $10 preview, history, effective-dating', async () => {
    const list = (await get('/admin/savers/markets').expect(200)).body.rows;
    expect(list.find((m: { code: string }) => m.code === 'AU')).toMatchObject({ status: 'LIVE', currency: 'AUD', scheduledChanges: 0 });
    const au = (await get('/admin/savers/markets/AU').expect(200)).body;
    expect(au.current).toMatchObject({ commissionBps: 2000, donationShareBps: 1000, estimatedFeeBps: 175, estimatedFeeFixedMinor: 30 });
    // $10 at 20% / 10% with the example fee (1.75% + 30c = 48c): business $7.62, Saveful $1.90, donation $0.19.
    expect(au.preview).toEqual({ grossMinor: 1000, estimatedFeeMinor: 48, businessMinor: 762, savefulMinor: 190, donationMinor: 19 });
    recordFixture('admin/market.json', au, 'response200');

    const write = (body: Record<string, unknown>) => post('/admin/savers/markets/AU/settings', { ...REASON, ...body });
    // 30 Nov is "today" in Melbourne; 1 Dec is the first allowed date.
    await write({ effectiveFrom: '2026-11-30', commissionBps: 2500 }).expect(400);
    await write({ effectiveFrom: '2026-12-01', commissionBps: 10001 }).expect(400);
    await write({ effectiveFrom: '2026-12-01', donationRecipientName: '' }).expect(400);
    await write({ effectiveFrom: '2026-12-01', commissionBps: 2000 }).expect(400);
    const created = (await write({ effectiveFrom: '2026-12-01', commissionBps: 2500 }).expect(201)).body;
    expect(created.version).toMatchObject({ commissionBps: 2500, donationShareBps: 1000, effectiveFrom: '2026-11-30T13:00:00.000Z', reason: REASON.reason });
    expect(created.preview).toMatchObject({ businessMinor: 714, savefulMinor: 238, donationMinor: 24 });
    recordFixture('admin/market-settings.json', { ...created, version: { ...created.version, versionId: 0, createdAt: '<iso>' } }, 'response201');
    await write({ effectiveFrom: '2026-12-01', commissionBps: 2400 }).expect(400);

    // Effective-dating: today's checkout still uses 20%; from 1 Dec (local) 25%.
    const markets = t.app.get(MarketSettingsService);
    expect((await markets.resolve('AU', NOW)).settings.commissionBps).toBe(2000);
    expect((await markets.resolve('AU', new Date('2026-11-30T13:00:00Z'))).settings.commissionBps).toBe(2500);

    const history = (await get('/admin/savers/markets/AU/history').expect(200)).body;
    expect(history.rows[0]).toMatchObject({ reason: REASON.reason, changedBy: { userId: adminId, name: 'Sam Saveful' }, changes: { commissionBps: { from: 2000, to: 2500 } } });
    expect(Object.keys(history.rows[0].changes)).toEqual(['commissionBps']);
    expect((await get('/admin/savers/markets/AU').expect(200)).body.scheduled).toHaveLength(1);
    await get('/admin/savers/markets/ZZ').expect(404);
    // The version row is the record (audit_logs need an organisation).
    expect(await audits()).toEqual([]);
  });

  it('orders: search by reference / short ref, detail with timeline + outbox and no consumer details, cancel and refund rules', async () => {
    const l = await listing({ saverPriceMinor: 600, quantityTotal: 5 });
    const o = await order(l, { quantity: 2 });
    const collected = await order(l, { status: SaversOrderStatus.COLLECTED });
    expect((await get(`/admin/savers/orders?q=${o.reference}`).expect(200)).body.rows.map((r: { orderId: string }) => r.orderId)).toEqual([o.publicId]);
    expect((await get(`/admin/savers/orders?q=%23${o.reference.slice(-4)}`).expect(200)).body.rows).toHaveLength(1);
    expect((await get('/admin/savers/orders?q=bob@example.com').expect(200)).body.rows).toEqual([]);

    const cancelled = (await post(`/admin/savers/orders/${o.publicId}/cancel`).expect(200)).body;
    expect(cancelled).toMatchObject({ status: 'CANCELLED_BY_ADMIN', refundedMinor: 1200, refundState: 'FULL' });
    expect(cancelled.timeline.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['CANCELLED']));
    expect(cancelled.outbox).toEqual([expect.objectContaining({ type: 'savers.order.cancelled', status: 'PENDING' })]);
    recordFixture('admin/order-detail.json', { ...cancelled, orderId: '<orderId>' }, 'response200');
    // No consumer details anywhere.
    const keys = JSON.stringify(cancelled);
    for (const k of ['purchaserId', 'consumerRef', 'purchaserRef', 'email', 'phone', 'usr_']) expect(keys).not.toContain(k);
    expect(await audits('savers.order.cancelled')).toHaveLength(1);
    // Cancelling again fails and leaves no second audit row.
    await post(`/admin/savers/orders/${o.publicId}/cancel`).expect(409);
    await post(`/admin/savers/orders/${collected.publicId}/cancel`).expect(409);
    expect(await audits('savers.order.cancelled')).toHaveLength(1);

    // Refund: at most what is left.
    const over = await post(`/admin/savers/orders/${collected.publicId}/refund`, { ...REASON, amountMinor: 601, businessCaused: false }).expect(400);
    expect(over.body.code).toBe('SAVERS_REFUND_EXCEEDS_REMAINING');
    const key = randomUUID();
    const part = (await http().post(`/api/v1/admin/savers/orders/${collected.publicId}/refund`).set(as(admin)).set('Idempotency-Key', key).send({ ...REASON, amountMinor: 200, businessCaused: true }).expect(200)).body;
    expect(part).toMatchObject({ refundedMinor: 200, refundState: 'PARTIAL', refunds: [expect.objectContaining({ amountMinor: 200, businessCaused: true, reason: 'ADMIN' })] });
    // A retry with the same key makes no second refund.
    await http().post(`/api/v1/admin/savers/orders/${collected.publicId}/refund`).set(as(admin)).set('Idempotency-Key', key).send({ ...REASON, amountMinor: 200, businessCaused: true }).expect(200);
    expect(await t.prisma.refund.count({ where: { orderId: collected.id } })).toBe(1);
    expect((await audits('savers.order.refunded')).length).toBeGreaterThanOrEqual(1);
    await get('/admin/savers/orders/cunknown0000000000000000').expect(404);
  });

  it('issues: propose (B24 sees it), resolve with a refund, outbox to sv1; flags review', async () => {
    const l = await listing({ saverPriceMinor: 800 });
    const o = await order(l, { status: SaversOrderStatus.COLLECTED });
    const issue = await t.prisma.supportIssue.create({ data: { orderId: o.id, consumerId: o.purchaserId, organisationId: orgId, siteId, reason: 'MISSING_ITEMS', details: 'Half the bag missing' } });
    const over = await post(`/admin/savers/issues/${issue.publicId}/propose`, { ...REASON, refundMinor: 801 }).expect(400);
    expect(over.body.code).toBe('SAVERS_REFUND_EXCEEDS_REMAINING');
    const proposed = (await post(`/admin/savers/issues/${issue.publicId}/propose`, { ...REASON, refundMinor: 400 }).expect(200)).body;
    expect(proposed).toMatchObject({ status: 'AWAITING_BUSINESS', proposedRefundMinor: 400, refundableMinor: 800, organisationName: 'The Coffee Co.' });
    recordFixture('admin/issue-propose.json', { ...proposed, id: '<issueId>', orderId: '<orderId>', proposedAt: '<iso>', reportedAt: '<iso>' }, 'response200');
    // The business sees the suggestion in B24.
    const b24 = (await http().get('/api/v1/savers/issues').set(as(owner)).expect(200)).body;
    expect(b24.rows[0]).toMatchObject({ proposedRefundMinor: 400, status: 'AWAITING_BUSINESS' });

    const resolved = (await post(`/admin/savers/issues/${issue.publicId}/resolve`, { ...REASON, resolution: 'REFUND', refundMinor: 400, businessCaused: true }).expect(200)).body;
    expect(resolved).toMatchObject({ status: 'RESOLVED', resolution: 'REFUND', refundMinor: 400, businessCaused: true });
    expect(await t.prisma.refund.findMany({ where: { orderId: o.id } })).toEqual([expect.objectContaining({ amountMinor: 400, reason: 'ISSUE_RESOLUTION' })]);
    expect((await t.prisma.saversOrder.findUniqueOrThrow({ where: { id: o.id } })).issueState).toBe('RESOLVED');
    const events = await t.prisma.outboxEvent.findMany({ where: { type: 'savers.issue.updated' }, orderBy: { id: 'asc' } });
    expect(events.map((e) => (e.payload as { data: { status: string } }).data.status)).toEqual(['AWAITING_BUSINESS', 'RESOLVED']);
    await post(`/admin/savers/issues/${issue.publicId}/resolve`, { ...REASON, resolution: 'NO_REFUND', businessCaused: false }).expect(409);
    expect((await audits()).map((a) => a.action)).toEqual(['savers.issue.refund_proposed', 'savers.issue.resolved']);
    expect((await get(`/admin/savers/issues?status=${SupportIssueStatus.RESOLVED}`).expect(200)).body.rows).toHaveLength(1);
    expect(JSON.stringify(resolved)).not.toMatch(/usr_|consumerId|purchaser/);

    const flag = await t.prisma.consumerFlag.create({ data: { consumerId: o.purchaserId, reason: ConsumerFlagReason.NO_SHOWS, count: 3 } });
    const flags = (await get('/admin/savers/flags').expect(200)).body;
    expect(flags.rows).toEqual([expect.objectContaining({ id: flag.id, reason: 'NO_SHOWS', count: 3, status: 'OPEN', consumerRef: expect.stringMatching(/^usr_/) })]);
    const reviewed = (await post(`/admin/savers/flags/${flag.id}/review`, { note: 'Spoke to the customer; first warning' }).expect(200)).body;
    expect(reviewed).toMatchObject({ status: 'REVIEWED', note: 'Spoke to the customer; first warning', reviewedAt: expect.any(String) });
    await post(`/admin/savers/flags/${flag.id}/review`, { note: 'again' }).expect(409);
    await post('/admin/savers/flags/999999/review', { note: 'none here' }).expect(404);
  });

  it('overview: KPIs per currency through the insights layer, food and what needs Saveful', async () => {
    const l = await listing({ saverPriceMinor: 600, quantityTotal: 10, collectionStart: new Date('2026-11-20T04:00:00Z'), collectionEnd: new Date('2026-11-20T06:00:00Z') });
    const o = await order(l, { status: SaversOrderStatus.COLLECTED, quantity: 2, payoutState: OrderPayoutState.FAILED });
    await t.prisma.saversOrder.update({ where: { id: o.id }, data: { collectedAt: new Date('2026-11-20T05:00:00Z') } });
    await t.prisma.consumerFlag.create({ data: { consumerId: o.purchaserId, reason: ConsumerFlagReason.ISSUES, count: 2 } });
    const res = (await get('/admin/savers/overview?from=2026-11-01&to=2026-11-30').expect(200)).body;
    expect(res.currencies).toEqual([expect.objectContaining({ currency: 'AUD', soldUnits: 2, listedUnits: 10, sellThroughPct: 20, salesMinor: 1200, uniqueBuyers: 1, orders: 1, grossMinor: 1200 })]);
    expect(res.activity).toEqual({ businesses: 1, sites: 1, listings: 1, unitsListed: 10 });
    expect(res.attention).toMatchObject({ openFlags: 1, failedPayouts: 1, suspendedBusinesses: 0 });
    recordFixture('admin/overview.json', res, 'response200');
    await get('/admin/savers/overview?market=ZZ').expect(404);
    await get('/admin/savers/overview?from=2025-01-01&to=2026-11-30').expect(400);
  });
});

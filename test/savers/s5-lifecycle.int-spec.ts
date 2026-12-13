import { ModuleKey, OrgRole, SaversActivationStatus, SaversListingStatus as S } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import { MarketSettingsService } from '../../src/modules/marketplace-core/markets/market-settings.service';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { ListingLifecycleService } from '../../src/modules/savers/listings/listing-lifecycle.service';
import { ListingsWorker } from '../../src/modules/savers/listings/listings.worker';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { createSaversApp, OrgType, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z'); // 11:00 Melbourne
const at = (iso: string) => new Date(iso);

/**
 * R-LST-20/21 on the local test DB: scheduled → live → ended by the lifecycle jobs (run through the BullMQ worker's
 * process()), the 5-minute sweep repairing missed jobs, the expiring notice sent once, and every step idempotent.
 */
describe('S5 listing lifecycle (local test DB)', () => {
  let t: SaversTestApp;
  let lifecycle: ListingLifecycleService;
  let worker: ListingsWorker;
  let orgId: number;
  let siteId: number;
  let owner: string;
  const run = (name: string, listingId = 0) => worker.process({ name, data: { listingId } } as never);

  beforeAll(async () => {
    t = await createSaversApp(NOW);
    lifecycle = t.app.get(ListingLifecycleService);
    worker = t.app.get(ListingsWorker);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.notifier.sent = [];
    t.realtime.events = [];
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (
      await createSite(t.prisma, orgId, {
        name: 'Melbourne',
        marketCode: 'AU',
        latitude: -37.81,
        longitude: 144.96,
        timezone: 'Australia/Melbourne',
        postcode: '3000',
      })
    ).id;
    await t.app.get(MarketSettingsService).invalidateSite(siteId);
    await t.prisma.orgModule.create({ data: { organisationId: orgId, module: ModuleKey.SAVERS, enabled: true } });
    await t.prisma.saversActivation.create({
      data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION },
    });
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    await t.prisma.payoutAccount.create({
      data: { organisationId: orgId, provider: 'FAKE', providerAccountId: 'acct_l', country: 'AU', chargesEnabled: true, payoutsEnabled: true },
    });
    const user = await createUser(t.prisma);
    await t.prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: user.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
  });

  /** Published through the API: available 13:00, collect 15:00–17:00 local (04:00–06:00Z). */
  async function scheduled(availableFrom = '2026-11-30T02:00:00Z'): Promise<number> {
    const http = request(t.app.getHttpServer());
    const draft = await http
      .post('/api/v1/savers/listings')
      .set({ Authorization: `Bearer ${owner}` })
      .send({
        siteId,
        kind: 'BAG',
        name: 'Bakery Bag',
        description: 'Bread and pastries.',
        categoryKey: 'BAKERY',
        foodType: 'MIXED',
        storage: 'AMBIENT',
        referencePriceMinor: 2400,
        saverPriceMinor: 800,
        quantityTotal: 5,
        availableFrom,
        collectionStart: '2026-11-30T04:00:00Z',
        collectionEnd: '2026-11-30T06:00:00Z',
        foodDateType: 'BEST_BEFORE',
        foodDate: '2026-12-01',
      })
      .expect(201);
    await http
      .post(`/api/v1/savers/listings/${draft.body.id}/publish`)
      .set({ Authorization: `Bearer ${owner}` })
      .send({ declarationAccepted: true, termsVersion: SAVERS_TERMS_VERSION })
      .expect(200);
    return (await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: draft.body.id } })).id;
  }
  const status = async (id: number) => (await t.prisma.saversListing.findUniqueOrThrow({ where: { id } })).status;

  it('scheduled → live → ended by the jobs; early or repeated jobs change nothing', async () => {
    const id = await scheduled();
    expect(await status(id)).toBe(S.SCHEDULED);
    expect(t.listingsQueue.scheduled).toHaveLength(1);

    await run('listing.go_live', id); // too early
    expect(await status(id)).toBe(S.SCHEDULED);

    t.clock.at = at('2026-11-30T02:00:00Z');
    await run('listing.go_live', id);
    await run('listing.go_live', id); // again: no-op
    expect(await status(id)).toBe(S.LIVE);
    expect((await t.prisma.outboxEvent.findMany()).map((e) => e.type)).toEqual(['savers.listing.published']);

    await run('listing.end', id); // too early
    expect(await status(id)).toBe(S.LIVE);
    t.clock.at = at('2026-11-30T06:00:00Z');
    await run('listing.end', id);
    await run('listing.end', id);
    const row = await t.prisma.saversListing.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: S.ENDED, endedAt: at('2026-11-30T06:00:00Z') });
    expect((await t.prisma.listingEvent.findMany({ where: { listingId: id }, orderBy: { id: 'asc' } })).map((e) => e.type)).toEqual([
      'CREATED',
      'PUBLISHED',
      'WENT_LIVE',
      'ENDED',
    ]);
    // the 5 unsold units are released
    expect(await t.prisma.stockMovement.findMany({ where: { refId: row.publicId } })).toEqual([
      expect.objectContaining({ type: 'WITHDRAWN', units: -5 }),
    ]);
    expect(t.realtime.events.map((e) => e.status)).toEqual(['SCHEDULED', 'LIVE', 'ENDED']);
  });

  it('the sweep repairs missed jobs: go-live, end, and a listing that missed both', async () => {
    const a = await scheduled();
    const b = await scheduled('2026-11-30T01:00:00Z');
    t.clock.at = at('2026-11-30T03:00:00Z');
    expect(await run('listing.sweep')).toBeUndefined();
    expect([await status(a), await status(b)]).toEqual([S.LIVE, S.LIVE]);

    const c = await scheduled('2026-11-30T03:30:00Z'); // never goes live: sweep after its window
    t.clock.at = at('2026-11-30T07:00:00Z');
    const result = await lifecycle.sweep();
    expect(result).toEqual({ wentLive: 0, ended: 3, noticesSent: 0 });
    expect([await status(a), await status(b), await status(c)]).toEqual([S.ENDED, S.ENDED, S.ENDED]);
    expect(await lifecycle.sweep()).toEqual({ wentLive: 0, ended: 0, noticesSent: 0 });
  });

  it('paused and sold-out listings end too; drafts never do', async () => {
    const paused = await scheduled('2026-11-30T00:00:00Z');
    await t.prisma.saversListing.update({ where: { id: paused }, data: { status: S.PAUSED, pausedReason: 'BUSINESS' } });
    const soldOut = await scheduled('2026-11-30T00:00:00Z');
    await t.prisma.saversListing.update({ where: { id: soldOut }, data: { status: S.SOLD_OUT, quantitySold: 5 } });
    await t.prisma.saversListing.create({
      data: {
        organisationId: orgId,
        siteId,
        kind: 'BAG',
        name: 'Draft',
        description: 'x',
        categoryKey: 'BAKERY',
        foodType: 'MIXED',
        storage: 'AMBIENT',
        referencePriceMinor: 2400,
        saverPriceMinor: 800,
        currency: 'AUD',
        quantityTotal: 1,
        availableFrom: NOW,
        collectionStart: at('2026-11-30T04:00:00Z'),
        collectionEnd: at('2026-11-30T06:00:00Z'),
        foodDateType: 'NOT_APPLICABLE',
        createdByUserId: 1,
      },
    });
    t.clock.at = at('2026-11-30T06:00:00Z');
    expect((await lifecycle.sweep()).ended).toBe(2);
    expect(await t.prisma.saversListing.count({ where: { status: S.DRAFT } })).toBe(1);
    expect(await t.prisma.saversListing.findUniqueOrThrow({ where: { id: paused } })).toMatchObject({ status: S.ENDED, pausedReason: null });
  });

  it('R-LST-21: one expiring notice 30 minutes before the end, only with food left', async () => {
    const id = await scheduled('2026-11-30T00:00:00Z');
    t.clock.at = at('2026-11-30T05:29:00Z'); // 31 min before the end
    await run('listing.expiring_notice', id);
    expect(t.notifier.sent).toEqual([]);

    t.clock.at = at('2026-11-30T05:30:00Z');
    await run('listing.expiring_notice', id);
    await lifecycle.sweep(); // the sweep would also send it: it must not send twice
    const row = await t.prisma.saversListing.findUniqueOrThrow({ where: { id } });
    expect(t.notifier.sent).toEqual([{ type: 'SAVERS_LISTING_EXPIRING', organisationId: orgId, listingId: row.publicId, remaining: 5 }]);

    const sold = await scheduled('2026-11-30T00:00:00Z');
    await t.prisma.saversListing.update({ where: { id: sold }, data: { quantitySold: 5, status: S.SOLD_OUT } });
    await run('listing.expiring_notice', sold);
    expect(t.notifier.sent).toHaveLength(1);
  });

  it('the sweep sends a missed expiring notice', async () => {
    await scheduled('2026-11-30T00:00:00Z');
    t.clock.at = at('2026-11-30T05:45:00Z');
    expect(await lifecycle.sweep()).toEqual({ wentLive: 0, ended: 0, noticesSent: 1 });
  });
});

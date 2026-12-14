/**
 * S6 over HTTP: E17 (internal HMAC), the §C discovery routes as sv1 calls them (responses checked against the zod
 * contract and written to contracts/fixtures/internal/ under savers:contract:write), consumer context, and the
 * platform-admin outbox replay (CONTRACT §E).
 */
import { randomUUID } from 'crypto';
import { AuditArea, OrgRole, OrgType, OutboxStatus, PlatformRole, VenueType } from '@prisma/client';
import * as request from 'supertest';
import { seedSavers } from '../../prisma/seed-savers';
import {
  DiscoverResponseSchema,
  ErrorBodySchema,
  OfferDetailSchema,
  ShopSchema,
  SitesBatchResponseSchema,
} from '../../src/modules/internal-api/contract/internal-savers.contract';
import { createOrganisation, createPlatformAdmin, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { internalHeaders } from './utils/internal-sign';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const CONSUMER = 'usr_665f1c2ab3d4e5f6a7b8c9d0';

describe('S6 internal API and outbox replay over HTTP (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let listingId: string;
  let admin: string;
  let owner: string;
  const http = () => request(t.app.getHttpServer());

  /** A GET signed exactly as sv1 will sign it (the path string is what is signed). */
  const iget = (pathWithQuery: string, over: Parameters<typeof internalHeaders>[4] = {}) =>
    http().get(pathWithQuery).set(internalHeaders('GET', pathWithQuery, '', t.clock.now(), over));
  const ipost = (pathWithQuery: string, body: unknown, over: Parameters<typeof internalHeaders>[4] = {}) => {
    const raw = JSON.stringify(body);
    return http().post(pathWithQuery).set(internalHeaders('POST', pathWithQuery, raw, t.clock.now(), over)).send(raw);
  };
  const discoverPath = `/api/v1/internal/savers/discover?lat=${HERE.lat}&lng=${HERE.lng}&radiusKm=5`;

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
    await prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_SINGLE, name: 'Local Bakery', venueType: VenueType.BAKERY })).id;
    siteId = (
      await createSite(prisma, orgId, {
        name: 'South Yarra', address: '123 Toorak Rd, South Yarra VIC 3141', postcode: '3141', marketCode: 'AU',
        timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng, collectionInstructions: 'Front counter.',
      })
    ).id;
    await prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (
      await insertListing(prisma, {
        organisationId: orgId, siteId, lat: HERE.lat + 0.004, lng: HERE.lng, quantitySold: 2,
        description: 'A mix of today’s bakery items, such as croissants, pastries, bread and rolls.',
        allergens: ['GLUTEN', 'MILK', 'EGG'], mayContainAllergens: true, instructions: 'Bring a bag if you have one.',
      })
    ).publicId;
    const adminUser = await createPlatformAdmin(prisma);
    admin = t.token({ sub: adminUser.id, platformRole: PlatformRole.PLATFORM_ADMIN });
    const ownerUser = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: ownerUser.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = t.token({ sub: ownerUser.id, orgId, orgType: OrgType.BUSINESS_SINGLE, orgRole: OrgRole.SUPER_ADMIN });
  });

  describe('E17: internal authentication', () => {
    const refused = (res: request.Response) => {
      expect(res.status).toBe(401);
      expect(ErrorBodySchema.parse(res.body)).toMatchObject({ code: 'INTERNAL_AUTH_INVALID' });
    };

    it('a correctly signed call passes', async () => {
      await iget(discoverPath).expect(200);
    });

    it('bad signature (other secret, or path changed after signing) → 401', async () => {
      refused(await iget(discoverPath, { secret: 'not-the-secret-at-all-0000' }));
      const headers = internalHeaders('GET', discoverPath, '', t.clock.now());
      refused(await http().get(`${discoverPath}&kind=BAG`).set(headers));
    });

    it('stale timestamp (> 300 s either way) → 401', async () => {
      const old = internalHeaders('GET', discoverPath, '', new Date(NOW.getTime() - 301_000));
      refused(await http().get(discoverPath).set(old));
      const future = internalHeaders('GET', discoverPath, '', new Date(NOW.getTime() + 301_000));
      refused(await http().get(discoverPath).set(future));
    });

    it('replayed nonce → 401', async () => {
      const headers = internalHeaders('GET', discoverPath, '', t.clock.now(), { nonce: randomUUID() });
      await http().get(discoverPath).set(headers).expect(200);
      refused(await http().get(discoverPath).set(headers));
    });

    it('unknown key id → 401', async () => {
      refused(await iget(discoverPath, { keyId: 'SV1_2025Z' }));
    });

    it('no headers, or a business JWT instead of a signature → 401', async () => {
      refused(await http().get(discoverPath));
      refused(await http().get(discoverPath).set({ Authorization: `Bearer ${owner}` }));
      refused(await http().get(discoverPath).set({ Authorization: `Bearer ${admin}` }));
    });

    it('404 while SAVERS_ENABLED is off', async () => {
      process.env.SAVERS_ENABLED = 'false';
      await iget(discoverPath).expect(404);
    });
  });

  describe('consumer context (X-Saveful-Consumer)', () => {
    it('creates the Consumer on first sight (ref + first name only) and follows name changes', async () => {
      await iget(discoverPath, { consumer: CONSUMER, consumerName: 'Mike' }).expect(200);
      expect(await t.prisma.consumer.findMany({ select: { consumerRef: true, displayName: true } })).toEqual([{ consumerRef: CONSUMER, displayName: 'Mike' }]);
      await iget(discoverPath, { consumer: CONSUMER, consumerName: 'Michael' }).expect(200);
      await iget(discoverPath, { consumer: CONSUMER }).expect(200);
      expect(await t.prisma.consumer.findMany({ select: { consumerRef: true, displayName: true } })).toEqual([{ consumerRef: CONSUMER, displayName: 'Michael' }]);
    });

    it('a malformed consumer ref → 401', async () => {
      const res = await iget(discoverPath, { consumer: 'mike@example.com' });
      expect(res.status).toBe(401);
    });
  });

  describe('§C discovery routes', () => {
    it('GET /internal/savers/discover: cards in the CONTRACT shape', async () => {
      const path = `${discoverPath}&sort=NEAREST&collection=ANY&page=1&pageSize=25`;
      const res = await iget(path).expect(200);
      const body = DiscoverResponseSchema.parse(res.body);
      expect(body.rows).toHaveLength(1);
      expect(body.rows[0]).toMatchObject({ id: listingId, siteRef: `site_${siteId}`, businessName: 'Local Bakery', remaining: 3, savingMinor: 1200 });
      recordFixture('internal/discover.json', { query: Object.fromEntries(new URL(path, 'http://x').searchParams) }, 'request');
      recordFixture('internal/discover.json', res.body, 'response200');
    });

    it('discover validation: lat/lng required, q ≥ 2 chars, radius ≤ 25 km, known categories and site refs', async () => {
      await iget('/api/v1/internal/savers/discover').expect(400);
      await iget(`${discoverPath}&q=a`).expect(400);
      await iget(`/api/v1/internal/savers/discover?lat=${HERE.lat}&lng=${HERE.lng}&radiusKm=30`).expect(400);
      await iget(`${discoverPath}&categories=BAKERY,NOPE`).expect(400);
      await iget(`${discoverPath}&siteRefs=12`).expect(400);
      await iget(`${discoverPath}&sort=CHEAPEST`).expect(400);
      const ok = await iget(`${discoverPath}&categories=BAKERY,PREPARED_MEALS&siteRefs=site_${siteId}&q=bak&useBy=TOMORROW`).expect(200);
      expect(ok.body.rows).toHaveLength(1);
    });

    it('GET /internal/savers/listings/:publicId: detail; unavailable → 404 SAVERS_LISTING_NOT_AVAILABLE', async () => {
      const res = await iget(`/api/v1/internal/savers/listings/${listingId}?lat=${HERE.lat}&lng=${HERE.lng}`).expect(200);
      const body = OfferDetailSchema.parse(res.body);
      expect(body.site).toMatchObject({ siteRef: `site_${siteId}`, address: '123 Toorak Rd, South Yarra VIC 3141', collectionInstructions: 'Front counter.' });
      expect(body.distanceMeters).toBeGreaterThan(400);
      recordFixture('internal/listing.json', res.body, 'response200');

      await t.prisma.saversListing.update({ where: { publicId: listingId }, data: { status: 'PAUSED' } });
      const gone = await iget(`/api/v1/internal/savers/listings/${listingId}`).expect(404);
      expect(ErrorBodySchema.parse(gone.body)).toEqual({ statusCode: 404, code: 'SAVERS_LISTING_NOT_AVAILABLE', message: 'This offer is no longer available.' });
      recordFixture('internal/listing.json', gone.body, 'response404NotAvailable');
    });

    it('GET /internal/savers/sites/:siteRef: shop + live offers; bad or unknown ref → 404', async () => {
      const res = await iget(`/api/v1/internal/savers/sites/site_${siteId}?lat=${HERE.lat}&lng=${HERE.lng}`).expect(200);
      const body = ShopSchema.parse(res.body);
      expect(body.offers.rows.map((r) => r.id)).toEqual([listingId]);
      recordFixture('internal/site.json', res.body, 'response200');
      await iget(`/api/v1/internal/savers/sites/${siteId}`).expect(404);
      await iget('/api/v1/internal/savers/sites/site_999999').expect(404);
    });

    it('POST /internal/savers/sites/batch: one row per known shop, in request order', async () => {
      const req = { siteRefs: ['site_999999', `site_${siteId}`], lat: HERE.lat, lng: HERE.lng };
      const res = await ipost('/api/v1/internal/savers/sites/batch', req).expect(200);
      const body = SitesBatchResponseSchema.parse(res.body);
      expect(body.rows).toEqual([
        { siteRef: `site_${siteId}`, name: 'South Yarra', businessName: 'Local Bakery', businessType: 'BAKERY', distanceMeters: 0, liveOfferCount: 1 },
      ]);
      recordFixture('internal/sites-batch.json', req, 'request');
      recordFixture('internal/sites-batch.json', res.body, 'response200');
      await ipost('/api/v1/internal/savers/sites/batch', { siteRefs: [] }).expect(400);
      await ipost('/api/v1/internal/savers/sites/batch', { siteRefs: Array.from({ length: 101 }, (_, i) => `site_${i + 1}`) }).expect(400);
      await ipost('/api/v1/internal/savers/sites/batch', { siteRefs: [`site_${siteId}`], lat: HERE.lat }).expect(400);
    });
  });

  describe('POST /admin/savers/outbox/:id/replay (CONTRACT §E)', () => {
    const replay = (id: string, body: Record<string, unknown>, token = admin) =>
      http().post(`/api/v1/admin/savers/outbox/${id}/replay`).set({ Authorization: `Bearer ${token}` }).send(body);
    const deadEvent = () =>
      t.prisma.outboxEvent.create({
        data: {
          type: 'savers.listing.published', aggregateType: 'SaversListing', aggregateId: listingId, status: OutboxStatus.DEAD,
          attempts: 12, lastError: 'HTTP 500', payload: { type: 'savers.listing.published', occurredAt: NOW.toISOString(), version: 1, data: {} },
        },
      });

    it('puts a DEAD event back to PENDING, nudges the dispatcher and audits the reason', async () => {
      const row = await deadEvent();
      const res = await replay(row.eventId, { reason: 'sv1 outage fixed' }).expect(200);
      expect(res.body).toEqual({ id: row.eventId, type: 'savers.listing.published', status: 'PENDING', attempts: 0, lastError: null });
      recordFixture('admin/outbox-replay.json', { reason: 'sv1 outage fixed' }, 'request');
      recordFixture('admin/outbox-replay.json', res.body, 'response200');
      expect(await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect(t.outboxQueue.nudges).toBeGreaterThan(0);
      const audit = await t.prisma.auditLog.findMany({ where: { area: AuditArea.SAVERS, action: 'outbox.replayed' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ organisationId: orgId, entityType: 'OutboxEvent', newValue: expect.objectContaining({ reason: 'sv1 outage fixed' }) });
    });

    it('reason required; only DEAD; unknown id; platform admins only', async () => {
      const row = await deadEvent();
      expect((await replay(row.eventId, { reason: '  ' }).expect(400)).body.code).toBe('SAVERS_REASON_REQUIRED');
      await replay(row.eventId, {}).expect(400);
      await replay(row.eventId, { reason: 'x' }, owner).expect(403);
      await replay(randomUUID(), { reason: 'x' }).expect(404);
      await replay('not-a-uuid', { reason: 'x' }).expect(400);
      await replay(row.eventId, { reason: 'first' }).expect(200);
      await replay(row.eventId, { reason: 'again' }).expect(409);
    });
  });
});

/**
 * S11b against the local test DB (R-MFC-03): GET /mfc/insights carries a `savers` block read from the food outcome
 * ledger, beside the Make Food Count figures and never inside them. Null without Savers activation; filtered by
 * period, site and reach, and by group / cluster / territory through the Savers listing's own snapshot; not on a
 * source drill-down. Runs the real MfcInsightsService.
 */
import { FoodSource, ModuleKey, OrgRole, OrgType, OutcomePathway, Prisma, SaversActivationStatus, WeightBasis } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { Jwtpayload } from '../../src/modules/auth/interface/jwt.interface';
import { MfcInsightsService } from '../../src/modules/make-food-count/services/mfc-insights.service';
import { MfcSaversBlock } from '../../src/modules/make-food-count/services/mfc-savers';
import { SAVERS_TERMS_VERSION } from '../../src/modules/savers/activation/activation.constants';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const RANGE = { from: '2026-11-01T00:00:00Z', to: '2026-11-30T23:59:59Z' };

describe('S11b Savers outcomes in MFC insights (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteA: number;
  let siteB: number;
  let otherSite: number;
  let owner: Jwtpayload;
  const insights = () => t.app.get(MfcInsightsService, { strict: false });
  const saversOf = async (query: { from: string; to: string; siteId?: number; groupId?: number }) =>
    ((await insights().insights(owner, query)) as unknown as { savers: MfcSaversBlock | null }).savers;

  /** One outcome on a listing whose snapshot puts it in `groupId`. */
  const outcome = async (
    siteId: number,
    pathway: OutcomePathway,
    units: number,
    weightKg: number | null,
    occurredAt: string,
    groupId: number | null = null,
    organisationId = orgId,
  ) => {
    const listing = await insertListing(t.prisma, { organisationId, siteId, lat: HERE.lat, lng: HERE.lng, snapshotGroupId: groupId });
    await t.prisma.saversListing.update({ where: { id: listing.id }, data: { rootListingId: listing.id } });
    await t.prisma.foodOutcome.create({
      data: {
        module: ModuleKey.SAVERS,
        pathway,
        siteId,
        organisationId,
        sourceType: 'TEST',
        sourceId: `${listing.publicId}:${pathway}`,
        rootListingId: listing.id,
        units,
        weightKg: weightKg === null ? null : new Prisma.Decimal(weightKg),
        weightBasis: weightKg === null ? WeightBasis.UNKNOWN : WeightBasis.ESTIMATED,
        occurredAt: new Date(occurredAt),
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
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(prisma);
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, name: 'Corner Grocer', region: 'AU' })).id;
    siteA = (await createSite(prisma, orgId, { name: 'South Yarra', marketCode: 'AU' })).id;
    siteB = (await createSite(prisma, orgId, { name: 'Richmond', marketCode: 'AU' })).id;
    const other = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' });
    otherSite = (await createSite(prisma, other.id, { name: 'Elsewhere', marketCode: 'AU' })).id;
    const user = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: user.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = { sub: user.id, email: 'owner@example.test', platformRole: 'ORG_USER', orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN };

    await outcome(siteA, OutcomePathway.SOLD_TO_CONSUMER, 8, 4, '2026-11-10T05:00:00Z', 77);
    await outcome(siteA, OutcomePathway.DONATED, 2, 1.25, '2026-11-11T05:00:00Z', 77);
    await outcome(siteA, OutcomePathway.NO_SHOW, 1, 0.5, '2026-11-12T05:00:00Z', 77);
    await outcome(siteB, OutcomePathway.SOLD_TO_CONSUMER, 3, null, '2026-11-12T05:00:00Z');
    await outcome(siteB, OutcomePathway.DISCARDED, 1, 0.5, '2026-11-13T05:00:00Z');
    await outcome(siteB, OutcomePathway.SOLD_TO_CONSUMER, 5, 2.5, '2026-10-30T05:00:00Z'); // before the range
    await outcome(otherSite, OutcomePathway.SOLD_TO_CONSUMER, 9, 9, '2026-11-10T05:00:00Z', null, other.id); // another organisation
  });

  it('null for an organisation that never activated Savers; the MFC payload is otherwise unchanged', async () => {
    const res = (await insights().insights(owner, RANGE)) as Record<string, unknown>;
    expect(res.savers).toBeNull();
    expect(res.overview).toEqual({ recordedKg: 0, recoveredKg: 0, notRecoveredKg: 0, estimatedMeals: 0, estimatedCo2Kg: 0 });
  });

  describe('activated', () => {
    beforeEach(async () => {
      await t.prisma.saversActivation.create({
        data: { organisationId: orgId, status: SaversActivationStatus.ACTIVE, termsVersion: SAVERS_TERMS_VERSION, activatedAt: NOW, acceptedAt: NOW },
      });
    });

    it('the organisation’s outcomes in range, beside (never inside) the MFC totals', async () => {
      const res = (await insights().insights(owner, RANGE)) as Record<string, unknown>;
      expect(res.overview).toEqual({ recordedKg: 0, recoveredKg: 0, notRecoveredKg: 0, estimatedMeals: 0, estimatedCo2Kg: 0 });
      expect(res.whatHappened).toMatchObject({ recordedKg: 0, collectedKg: 0 });
      expect(res.savers).toEqual({
        foodSavedKg: 5.25,
        soldToCustomersKg: 4,
        donatedKg: 1.25,
        discardedKg: 0.5,
        withdrawnToRetailKg: 0,
        otherKg: 0,
        noShowUnits: 1,
        unknownWeightUnits: 3,
        weightBasis: 'ESTIMATED',
        byPathway: [
          { pathway: 'SOLD_TO_CONSUMER', units: 11, kg: 4 },
          { pathway: 'DONATED', units: 2, kg: 1.25 },
          { pathway: 'DISCARDED', units: 1, kg: 0.5 },
          { pathway: 'NO_SHOW', units: 1, kg: 0 },
        ],
        bySite: [
          { siteId: siteA, siteName: 'South Yarra', kg: 5.25 },
          { siteId: siteB, siteName: 'Richmond', kg: 0 },
        ],
      });
    });

    it('site, group (listing snapshot) and out-of-reach filters; a source drill-down has no savers block', async () => {
      const bySite = await saversOf({ ...RANGE, siteId: siteB });
      expect(bySite).toMatchObject({ foodSavedKg: 0, discardedKg: 0.5, bySite: [{ siteId: siteB, kg: 0 }] });

      const byGroup = await saversOf({ ...RANGE, groupId: 77 });
      expect(byGroup).toMatchObject({ foodSavedKg: 5.25, discardedKg: 0, noShowUnits: 1 });

      const outOfReach = await saversOf({ ...RANGE, siteId: otherSite });
      expect(outOfReach).toMatchObject({ foodSavedKg: 0, byPathway: [] });

      const october = await saversOf({ from: '2026-10-01T00:00:00Z', to: '2026-10-31T23:59:59Z' });
      expect(october).toMatchObject({ soldToCustomersKg: 2.5 });

      const drill = (await insights().insights(owner, RANGE, FoodSource.OVERPRODUCTION)) as Record<string, unknown>;
      expect('savers' in drill).toBe(false);
    });
  });
});

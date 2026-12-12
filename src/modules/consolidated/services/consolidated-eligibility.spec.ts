import { ForbiddenException } from '@nestjs/common';
import { canAnswerChilledFood, roundKm, suburbOf } from './consolidated-charity-ref';
import { ConsolidatedCharityOptionsService, splitCollectedBefore } from './consolidated-charity-options.service';
import { ConsolidatedChilledFoodService } from './consolidated-chilled-food.service';
import {
  CharityCandidate, ConsolidatedEligibilityService, DEFAULT_CHARITY_RADIUS_KM, EligibilityFacts,
  charityRadiusKm, eligibilityReason, matchesQuery,
} from './consolidated-eligibility';

/** BR1, BR2, BR12, X9, SPEC §9.1 and §9.6. */
describe('Preferred charities: eligibility, picker and chilled food', () => {
  describe('charityRadiusKm (BR1)', () => {
    it.each([
      [{ pickupRadiusKm: 12 }, { radiusKm: 5 }, 12],
      [{ pickupRadiusKm: null }, { radiusKm: 5 }, 5],
      [{ pickupRadiusKm: null }, null, DEFAULT_CHARITY_RADIUS_KM],
      [{ pickupRadiusKm: 0 }, { radiusKm: 0 }, DEFAULT_CHARITY_RADIUS_KM],
      [{ pickupRadiusKm: -3 }, { radiusKm: 7 }, 7],
    ])('site %j, prefs %j → %d km', (site, prefs, km) => {
      expect(charityRadiusKm(site, prefs)).toBe(km);
    });
  });

  describe('eligibilityReason (BR1, BR2)', () => {
    const ok: EligibilityFacts = {
      found: true, orgType: 'CHARITY_SINGLE' as any, isActive: true, deactivatedAt: null,
      lat: -37.8, lng: 144.9, distanceKm: 4, radiusKm: 5,
    };
    it.each<[string, Partial<EligibilityFacts>, string | null]>([
      ['eligible', {}, null],
      ['exactly on the boundary', { distanceKm: 5 }, null],
      ['just outside', { distanceKm: 5.01 }, 'OUT_OF_RANGE'],
      ['missing', { found: false }, 'NOT_FOUND'],
      ['a business', { orgType: 'BUSINESS_SINGLE' }, 'NOT_A_CHARITY'],
      ['a farmer (animal feed)', { orgType: 'FARMER_CONSUMER' as any }, 'NOT_A_CHARITY'],
      ['inactive', { isActive: false }, 'INACTIVE'],
      ['deactivated', { deactivatedAt: new Date() }, 'INACTIVE'],
      ['not on the map', { lat: null }, 'INACTIVE'],
      ['multi-site charity', { orgType: 'CHARITY_MULTI' }, null],
    ])('%s', (_name, patch, reason) => {
      expect(eligibilityReason({ ...ok, ...patch })).toBe(reason);
    });
  });

  it.each([
    ['137 Beach Street, Port Melbourne VIC 3207, Australia', 'Port Melbourne'],
    ['12 King St, South Melbourne', 'South Melbourne'],
    ['Port Melbourne VIC 3207', 'Port Melbourne'],
    ['137 Beach Street', null],
    [null, null],
  ])('suburbOf(%j) → %j', (address, suburb) => {
    expect(suburbOf(address)).toBe(suburb);
  });

  it('rounds distances to one decimal', () => {
    expect(roundKm(0.249)).toBe(0.2);
    expect(roundKm(3.85)).toBe(3.9);
    expect(roundKm(null)).toBeNull();
  });

  const candidate = (siteId: number, orgId: number, distanceKm: number, name = `C${siteId}`): CharityCandidate => ({
    siteId, orgId, name, siteName: name, address: null, suburb: 'Port Melbourne',
    acceptsChilledFood: null, distanceKm, radiusKm: 10, reason: null,
  });

  it('q matches name or suburb, case-insensitively', () => {
    const c = candidate(1, 1, 1, 'Thankful Foundation');
    expect(matchesQuery(c, 'thank')).toBe(true);
    expect(matchesQuery(c, 'PORT')).toBe(true);
    expect(matchesQuery(c, 'zzz')).toBe(false);
    expect(matchesQuery(c, '  ')).toBe(true);
  });

  it('collected-before shows each org once, at its nearest site; nobody is in both lists', () => {
    const split = splitCollectedBefore(
      [candidate(10, 1, 3), candidate(11, 1, 0.5), candidate(20, 2, 1), candidate(30, 3, 2)],
      new Set([1]),
    );
    expect(split.collectedBefore.map((c) => c.siteId)).toEqual([11]);
    expect(split.nearby.map((c) => c.siteId)).toEqual([20, 30, 10]);
  });

  describe('ConsolidatedEligibilityService', () => {
    const row = (siteId: number, patch: Record<string, unknown> = {}) => ({
      siteId, orgId: siteId * 10, orgName: `Org ${siteId}`, orgType: 'CHARITY', siteName: null,
      address: '1 A St, Port Melbourne VIC 3207', isActive: true, deactivatedAt: null,
      latitude: -37.8, longitude: 144.9, pickupRadiusKm: null, prefsRadiusKm: null,
      acceptsChilledFood: null, distanceKm: '2.0', ...patch,
    });

    it('without siteIds: only eligible sites, nearest first', async () => {
      const prisma: any = {
        $queryRaw: jest.fn(async () => [
          row(1, { distanceKm: '4.0' }),
          row(2, { distanceKm: '1.0' }),
          row(3, { distanceKm: '8', pickupRadiusKm: 5 }), // outside its own 5 km
        ]),
      };
      const out = await new ConsolidatedEligibilityService(prisma).eligibleCharitySites({ lat: 0, lng: 0 });
      expect(out.map((c) => c.siteId)).toEqual([2, 1]);
      expect(out[0].suburb).toBe('Port Melbourne');
    });

    it('with siteIds: those sites in the given order, with reasons and NOT_FOUND', async () => {
      const prisma: any = {
        $queryRaw: jest.fn(async () => [row(1), row(2, { isActive: false })]),
      };
      const out = await new ConsolidatedEligibilityService(prisma).eligibleCharitySites(
        { lat: 0, lng: 0 }, { siteIds: [2, 9, 1] },
      );
      expect(out.map((c) => [c.siteId, c.reason])).toEqual([[2, 'INACTIVE'], [9, 'NOT_FOUND'], [1, null]]);
    });
  });

  describe('GET /groups/:groupId/charity-options (§9.1)', () => {
    function svc(eligible: CharityCandidate[], checked: CharityCandidate[] = [], collected: number[] = []) {
      const prisma: any = {
        consolidatedCollectionPoint: {
          findFirst: jest.fn(async () => ({ id: 12, lat: -37.8, lng: 144.9 })),
        },
        foodClaim: { findMany: jest.fn(async () => collected.map((claimantOrgId) => ({ claimantOrgId }))) },
      };
      const access: any = {
        assertManager: jest.fn(async () => ({ hostSiteId: 100, sites: [{ siteId: 101 }] })),
      };
      const eligibility: any = {
        eligibleCharitySites: jest.fn(async (_p: unknown, opts?: { siteIds?: number[] }) =>
          opts?.siteIds ? checked : eligible),
      };
      return { service: new ConsolidatedCharityOptionsService(prisma, access, eligibility), prisma, access };
    }

    it('splits, counts before q, and re-checks selected ids', async () => {
      const { service, prisma, access } = svc(
        [candidate(812, 301, 0.2, 'Thankful Foundation'), candidate(990, 350, 3.8, 'Example Food Relief')],
        [candidate(812, 301, 0.2), { ...candidate(640, 290, 9), reason: 'OUT_OF_RANGE' }],
        [301],
      );
      const out = await service.options({ sub: 1 } as any, 4, { q: 'thank', siteIds: [812, 640] });
      expect(access.assertManager).toHaveBeenCalled(); // BR13
      expect(out.pointId).toBe(12);
      expect(out.eligibleCount).toBe(2);
      expect(out.collectedBefore.map((c) => c.siteId)).toEqual([812]);
      expect(out.nearby).toEqual([]);
      expect(out.selected).toEqual([
        { siteId: 812, eligible: true },
        { siteId: 640, eligible: false, reason: 'OUT_OF_RANGE' },
      ]);
      // Collected-before looks at every site of the group, host included.
      expect(prisma.foodClaim.findMany.mock.calls[0][0].where.listing.siteId.in).toEqual([100, 101]);
    });

    it('omits `selected` without siteIds', async () => {
      const { service } = svc([candidate(1, 1, 1)]);
      const out = await service.options({ sub: 1 } as any, 4, {});
      expect(out.selected).toBeUndefined();
      expect(out.nearby.map((c) => c.siteId)).toEqual([1]);
    });
  });

  describe('canAnswerChilledFood (X9, §7.6.1)', () => {
    const ctx = (org?: string, site?: string) => ({
      orgRoles: new Map(org ? [[1, org as any]] : []),
      siteRoles: new Map(site ? [[5, site as any]] : []),
    });
    const site = { id: 5, organisationId: 1, orgType: 'CHARITY_MULTI' as any };
    it.each<[string, ReturnType<typeof ctx>, any, boolean]>([
      ['org owner', ctx('SUPER_ADMIN'), site, true],
      ['org admin', ctx('ORG_ADMIN'), site, true],
      ['site admin', ctx('ORG_MEMBER', 'SITE_ADMIN'), site, true],
      ['staff', ctx('ORG_MEMBER', 'STAFF'), site, false],
      ['driver', ctx(undefined, 'DRIVER'), site, false],
      ['plain member', ctx('ORG_MEMBER'), site, false],
      ['admin of a business site', ctx('SUPER_ADMIN'), { ...site, orgType: 'BUSINESS_SINGLE' }, false],
      ['site admin of another site', ctx(undefined, 'SITE_ADMIN'), { ...site, id: 6 }, false],
    ])('%s → %s', (_name, c, s, can) => {
      expect(canAnswerChilledFood(c, s)).toBe(can);
    });
  });

  describe('PUT /charity/chilled-food (§9.6)', () => {
    function svc(sites: { id: number; organisationId: number; acceptsChilledFood: boolean | null }[], roles: { org?: string; site?: Record<number, string> }) {
      const store = new Map(sites.map((s) => [s.id, { ...s, name: `Site ${s.id}`, organisationName: 'Thankful', isActive: true, deactivatedAt: null, address: null }]));
      const prisma: any = {
        orgMemeberShip: { findMany: jest.fn(async () => (roles.org ? [{ organisationId: 1, orgRole: roles.org }] : [])) },
        siteAccess: {
          findMany: jest.fn(async () => Object.entries(roles.site ?? {}).map(([siteId, siteRole]) => ({ siteId: Number(siteId), siteRole }))),
        },
        organisation: { findMany: jest.fn(async () => [{ id: 1, organizationType: 'CHARITY_MULTI' }]) },
        site: {
          findMany: jest.fn(async ({ where }: any) => {
            const all = [...store.values()];
            if (where.id?.in) return all.filter((s) => where.id.in.includes(s.id));
            return all.filter((s) => s.acceptsChilledFood === null);
          }),
          updateMany: jest.fn(async ({ where, data }: any) => {
            const s = store.get(where.id);
            if (!s || s.acceptsChilledFood !== null) return { count: 0 };
            s.acceptsChilledFood = data.acceptsChilledFood;
            return { count: 1 };
          }),
        },
      };
      prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
      const audit: any = { actorFrom: jest.fn(async () => ({})), log: jest.fn() };
      const cache: any = { invalidateLocations: jest.fn(async () => undefined), invalidateLocation: jest.fn(async () => undefined) };
      return { service: new ConsolidatedChilledFoodService(prisma, audit, cache), store, audit, cache };
    }

    it('first answer wins; returns what is still pending', async () => {
      const { service, store, audit } = svc(
        [{ id: 5, organisationId: 1, acceptsChilledFood: null }, { id: 6, organisationId: 1, acceptsChilledFood: false }],
        { org: 'ORG_ADMIN' },
      );
      const out = await service.save({ sub: 1 } as any, {
        sites: [{ siteId: 5, acceptsChilledFood: true }, { siteId: 6, acceptsChilledFood: true }],
      });
      expect(store.get(5)!.acceptsChilledFood).toBe(true);
      expect(store.get(6)!.acceptsChilledFood).toBe(false); // someone answered already
      expect(audit.log).toHaveBeenCalledTimes(1);
      expect(out.pending).toEqual([]);
    });

    it('clears the cached site list for answered sites only, so site settings show it at once', async () => {
      const { service, cache } = svc(
        [{ id: 5, organisationId: 1, acceptsChilledFood: null }, { id: 6, organisationId: 1, acceptsChilledFood: false }],
        { org: 'ORG_ADMIN' },
      );
      await service.save({ sub: 1 } as any, {
        sites: [{ siteId: 5, acceptsChilledFood: true }, { siteId: 6, acceptsChilledFood: true }],
      });
      expect(cache.invalidateLocations).toHaveBeenCalledWith(1);
      expect(cache.invalidateLocation).toHaveBeenCalledTimes(1);
      expect(cache.invalidateLocation).toHaveBeenCalledWith(5);
    });

    it('a cache failure never fails the save', async () => {
      const { service, store, cache } = svc([{ id: 5, organisationId: 1, acceptsChilledFood: null }], { org: 'ORG_ADMIN' });
      cache.invalidateLocations.mockRejectedValue(new Error('redis down'));
      await expect(service.save({ sub: 1 } as any, { sites: [{ siteId: 5, acceptsChilledFood: false }] })).resolves.toEqual({ pending: [] });
      expect(store.get(5)!.acceptsChilledFood).toBe(false);
    });

    it('403 PC_NOT_YOUR_SITE and nothing saved when any site is not the caller’s', async () => {
      const { service, store } = svc(
        [{ id: 5, organisationId: 1, acceptsChilledFood: null }, { id: 6, organisationId: 1, acceptsChilledFood: null }],
        { site: { 5: 'SITE_ADMIN' } },
      );
      const err = await service
        .save({ sub: 1 } as any, { sites: [{ siteId: 5, acceptsChilledFood: true }, { siteId: 6, acceptsChilledFood: true }] })
        .catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.getResponse()).toMatchObject({ error: 'PC_NOT_YOUR_SITE', siteIds: [6] });
      expect(store.get(5)!.acceptsChilledFood).toBeNull();
    });

    it('GET: a site admin sees only their own site; staff see nothing', async () => {
      const sites = [{ id: 5, organisationId: 1, acceptsChilledFood: null }, { id: 6, organisationId: 1, acceptsChilledFood: null }];
      expect((await svc(sites, { site: { 5: 'SITE_ADMIN' } }).service.pending({ sub: 1 } as any)).pending.map((p) => p.siteId)).toEqual([5]);
      expect((await svc(sites, { site: { 5: 'STAFF' } }).service.pending({ sub: 1 } as any)).pending).toEqual([]);
      expect((await svc(sites, { org: 'SUPER_ADMIN' }).service.pending({ sub: 1 } as any)).pending.map((p) => p.siteId)).toEqual([5, 6]);
    });
  });
});

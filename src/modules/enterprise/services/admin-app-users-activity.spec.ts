import { AdminAppUsersService } from './admin-app-users.service';

/**
 * A shared (consolidated) collection keeps the group's master claim on a hidden
 * master listing and one CONSOLIDATED_ALLOCATION claim per site listing. The
 * admin feed must hand each site listing its own allocation, or the portal
 * shows a collected listing as "Claimed".
 */
describe('AdminAppUsersService.listActivity — shared collection listings', () => {
  const collectedAt = new Date('2026-12-19T06:30:00Z');

  function serviceWith(prisma: Record<string, any>) {
    return new AdminAppUsersService(prisma as any);
  }

  function fakePrisma() {
    const listing = {
      id: 286,
      siteId: 7,
      status: 'CLAIMED',
      createdAt: new Date('2026-12-19T05:39:00Z'),
      organisationId: 1,
      listingType: 'HUMAN',
      recoveryPathway: 'FOOD_FOR_PEOPLE',
      totalQtyKg: 5,
      remainingQtyKg: 0,
      pickupAddress: null,
      pickupPostcode: null,
      pickupFromTime: null,
      pickupByTime: null,
      bestBefore: null,
      site: { name: 'S4B.com Princes pier', organisationName: 'Thankful' },
      foodItems: [{ name: 'Baked Goods', totalQtyKg: 5 }],
      foodClaims: [
        {
          id: 901,
          status: 'COLLECTED',
          collectedAt,
          claimItems: [{ qtyKg: 3 }, { qtyKg: 2 }],
        },
      ],
    };
    return {
      organisation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 1, name: 'Thankful', organizationType: 'BUSINESS_MULTI', createdAt: new Date('2026-01-01') },
        ]),
      },
      foodListing: { findMany: jest.fn().mockResolvedValue([listing]) },
      foodClaim: { findMany: jest.fn().mockResolvedValue([]) },
      orgMemeberShip: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
    };
  }

  it('returns each site listing with its own collected allocation claim', async () => {
    const prisma = fakePrisma();
    const result = await serviceWith(prisma).listActivity();

    expect(result.listings).toHaveLength(1);
    expect(result.listings![0]).toMatchObject({
      id: 286,
      status: 'CLAIMED',
      foodClaims: [{ id: 901, status: 'COLLECTED', collectedAt, qtyKg: 5 }],
    });
  });

  it('asks for allocation claims on listings but never master or cancelled claims', async () => {
    const prisma = fakePrisma();
    await serviceWith(prisma).listActivity();

    const args = prisma.foodListing.findMany.mock.calls[0][0];
    expect(args.where.consolidatedRole).toEqual({ not: 'MASTER' });
    expect(args.select.foodClaims.where).toEqual({
      claimKind: { not: 'CONSOLIDATED_MASTER' },
      status: { not: 'CANCELLED' },
    });
  });

  it('leaves the collections list counting the master, not its allocations', async () => {
    const prisma = fakePrisma();
    await serviceWith(prisma).listActivity();

    const args = prisma.foodClaim.findMany.mock.calls[0][0];
    expect(args.where.claimKind).toEqual({ not: 'CONSOLIDATED_ALLOCATION' });
  });
});

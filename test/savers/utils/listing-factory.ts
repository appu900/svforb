/** Inserts Savers listings straight into the test DB (discovery and outbox specs), location set like publish does. */
import { FoodDateType, FoodType, Prisma, PrismaClient, ProductKind, SaversListing, SaversListingStatus, StorageKind } from '@prisma/client';

export interface ListingSeed extends Partial<Prisma.SaversListingUncheckedCreateInput> {
  organisationId: number;
  siteId: number;
  lat: number;
  lng: number;
}

export async function insertListing(prisma: PrismaClient, seed: ListingSeed): Promise<SaversListing> {
  const { lat, lng, ...over } = seed;
  const l = await prisma.saversListing.create({
    data: {
      kind: ProductKind.BAG,
      name: 'Bakery Bag',
      description: 'A mix of today’s bakery items.',
      categoryKey: 'BAKERY',
      foodType: FoodType.READY_TO_EAT,
      allergens: ['GLUTEN'],
      storage: StorageKind.AMBIENT,
      referencePriceMinor: 1800,
      saverPriceMinor: 600,
      currency: 'AUD',
      quantityTotal: 5,
      availableFrom: new Date('2026-11-29T22:00:00Z'),
      collectionStart: new Date('2026-11-30T04:00:00Z'),
      collectionEnd: new Date('2026-11-30T06:00:00Z'),
      foodDateType: FoodDateType.BEST_BEFORE,
      foodDate: new Date('2026-12-02'),
      status: SaversListingStatus.LIVE,
      publishedAt: new Date('2026-11-29T22:00:00Z'),
      firstLiveAt: new Date('2026-11-29T22:00:00Z'),
      createdByUserId: 1,
      ...over,
    },
  });
  await prisma.$executeRaw`UPDATE "savers_listings" SET "location" = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography WHERE "id" = ${l.id}`;
  return l;
}

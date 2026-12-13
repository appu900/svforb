import { NotFoundException } from '@nestjs/common';
import {
  OrgType,
  Pathway,
  PrismaClient,
  Product,
  ProductKind,
  ProductScope,
  StockAllocationStatus,
  StockMovementType,
  StorageKind,
  FoodType,
} from '@prisma/client';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { SaversException } from '../../src/modules/savers/savers.errors';
import { StockService } from '../../src/modules/savers/stock/stock.service';
import { createOrganisation, createSite, createTestPrisma, truncateSavers, truncateTables } from '../utils/db';

const LISTING = (id: string) => ({ type: 'SAVERS_LISTING', id });

function codeOf(err: unknown): string | undefined {
  if (err instanceof SaversException) return (err.getResponse() as { code: string }).code;
  return undefined;
}

describe('S3 StockService (local test DB)', () => {
  let prisma: PrismaClient;
  let stock: StockService;
  let orgId: number;
  let siteA: number;
  let siteB: number;
  let pot: Product;

  beforeAll(() => {
    prisma = createTestPrisma();
    stock = new StockService(prisma as unknown as PrismaService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateSavers(prisma);
    await truncateTables(prisma, ['users', 'organisations', 'sites']);
    const org = await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI });
    orgId = org.id;
    siteA = (await createSite(prisma, orgId, { name: 'Melbourne' })).id;
    siteB = (await createSite(prisma, orgId, { name: 'Geelong' })).id;
    // B04C example: Greek yoghurt pot 170 g, shared library product.
    pot = await prisma.product.create({
      data: {
        organisationId: orgId,
        scope: ProductScope.ORG,
        kind: ProductKind.ITEM,
        name: 'Greek yoghurt pot 170 g',
        description: 'Plain Greek yoghurt',
        categoryKey: 'DAIRY_EGGS',
        foodType: FoodType.READY_TO_EAT,
        storage: StorageKind.CHILLED,
        netWeightKg: 0.17,
        itemsPerCarton: 12,
        sku: 'CC-YP170',
      },
    });
  });

  it('B04C maths: 36 pots = 6 Savers + 24 Sell More + 0 Connect + 6 not listed (6.12 kg)', async () => {
    await stock.setOnHand(pot.id, siteA, 36, { type: 'MANUAL', id: 'count-1' });
    await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 6, source: LISTING('l1') });
    await stock.allocate({
      productId: pot.id,
      siteId: siteA,
      pathway: Pathway.SELL_MORE,
      units: 24,
      source: { type: 'SELL_MORE_OFFER', id: 'o1' },
    });

    expect(await stock.summary(pot.id, siteA)).toEqual({
      siteId: siteA,
      onHandUnits: 36,
      listedSavers: 6,
      listedSellMore: 24,
      offeredConnect: 0,
      notListed: 6,
      onHandKg: 6.12,
    });
    // The other site of the org has its own (untracked) balance.
    expect(await stock.summary(pot.id, siteB)).toEqual({
      siteId: siteB,
      onHandUnits: null,
      listedSavers: 0,
      listedSellMore: 0,
      offeredConnect: 0,
      notListed: null,
      onHandKg: null,
    });
  });

  it('untracked stock (no StockBalance): allocations are recorded, never limited, and only listed counts show', async () => {
    await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 500, source: LISTING('l1') });
    await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.CONNECT, units: 3, source: LISTING('d1') });
    const summary = await stock.summary(pot.id, siteA);
    expect(summary).toMatchObject({ onHandUnits: null, listedSavers: 500, offeredConnect: 3, notListed: null, onHandKg: null });
    expect(await prisma.stockBalance.count()).toBe(0);
  });

  it('refuses to allocate more than is not listed (SAVERS_INSUFFICIENT_STOCK)', async () => {
    await stock.setOnHand(pot.id, siteA, 10, { type: 'MANUAL', id: 'c' });
    await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 8, source: LISTING('l1') });
    const err = await stock
      .allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SELL_MORE, units: 3, source: LISTING('l2') })
      .catch((e: unknown) => e);
    expect(codeOf(err)).toBe('SAVERS_INSUFFICIENT_STOCK');
    expect((err as SaversException).getStatus()).toBe(409);
  });

  it('20 parallel allocations of 1 unit against 5 on hand: exactly 5 succeed, never oversold', async () => {
    await stock.setOnHand(pot.id, siteA, 5, { type: 'MANUAL', id: 'c' });
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 1, source: LISTING(`l${i}`) }),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(5);
    expect(failed).toHaveLength(15);
    expect(failed.every((r) => codeOf(r.reason) === 'SAVERS_INSUFFICIENT_STOCK')).toBe(true);
    expect((await stock.summary(pot.id, siteA)).listedSavers).toBe(5);
  });

  it('parallel consumes of one allocation never take more than it holds', async () => {
    await stock.setOnHand(pot.id, siteA, 10, { type: 'MANUAL', id: 'c' });
    const a = await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 4, source: LISTING('l1') });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => stock.consume(a.id, { units: 1 })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(4);
    const after = await prisma.stockAllocation.findUniqueOrThrow({ where: { id: a.id } });
    expect(after).toMatchObject({ units: 0, consumedUnits: 4, status: StockAllocationStatus.CONSUMED });
    expect(await stock.summary(pot.id, siteA)).toMatchObject({ onHandUnits: 6, listedSavers: 0, notListed: 6 });
  });

  it('release returns units to not listed; consume takes them out of stock; movements record both', async () => {
    await stock.setOnHand(pot.id, siteA, 36, { type: 'MANUAL', id: 'c' });
    const a = await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 6, source: LISTING('l1') });
    await stock.consume(a.id, { units: 2, ref: { type: 'SAVERS_ORDER', id: 'o1' } });
    expect(await stock.summary(pot.id, siteA)).toMatchObject({ onHandUnits: 34, listedSavers: 4, notListed: 30 });

    const released = await stock.release(a.id);
    expect(released).toMatchObject({ units: 0, consumedUnits: 2, releasedUnits: 4, status: StockAllocationStatus.CONSUMED });
    expect(await stock.summary(pot.id, siteA)).toMatchObject({ onHandUnits: 34, listedSavers: 0, notListed: 34 });

    const moves = await prisma.stockMovement.findMany({ orderBy: { id: 'asc' } });
    expect(moves.map((m) => [m.type, m.units, m.refType, m.refId])).toEqual([
      [StockMovementType.ADJUSTED, 36, 'MANUAL', 'c'],
      [StockMovementType.LISTED, 6, 'SAVERS_LISTING', 'l1'],
      [StockMovementType.SOLD, -2, 'SAVERS_ORDER', 'o1'],
      [StockMovementType.WITHDRAWN, -4, 'SAVERS_LISTING', 'l1'],
    ]);
  });

  it('a fully released allocation is RELEASED; Connect consumption is a DONATED movement', async () => {
    const r = await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 2, source: LISTING('l1') });
    expect((await stock.release(r.id)).status).toBe(StockAllocationStatus.RELEASED);
    const d = await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.CONNECT, units: 2, source: LISTING('d1') });
    await stock.consume(d.id);
    const last = await prisma.stockMovement.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(last).toMatchObject({ type: StockMovementType.DONATED, units: -2, pathway: Pathway.CONNECT });
  });

  it('rejects bad units, over-consumption, stock below what is listed, and a SITE product used at another site', async () => {
    await stock.setOnHand(pot.id, siteA, 10, { type: 'MANUAL', id: 'c' });
    const a = await stock.allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units: 4, source: LISTING('l1') });

    for (const units of [0, -1, 1.5]) {
      const e = await stock
        .allocate({ productId: pot.id, siteId: siteA, pathway: Pathway.SAVERS, units, source: LISTING('x') })
        .catch((err: unknown) => err);
      expect(codeOf(e)).toBe('SAVERS_INVALID_QUANTITY');
    }
    expect(codeOf(await stock.consume(a.id, { units: 5 }).catch((e: unknown) => e))).toBe('SAVERS_INVALID_QUANTITY');
    expect(codeOf(await stock.setOnHand(pot.id, siteA, 3, { type: 'MANUAL', id: 'c2' }).catch((e: unknown) => e))).toBe(
      'SAVERS_INVALID_QUANTITY',
    );

    const local = await prisma.product.create({
      data: {
        organisationId: orgId,
        scope: ProductScope.SITE,
        siteId: siteA,
        kind: ProductKind.BAG,
        name: 'Bakery Bag',
        description: 'A selection of bakery items',
        categoryKey: 'BAKERY',
        foodType: FoodType.MIXED,
        storage: StorageKind.AMBIENT,
      },
    });
    const wrongSite = await stock
      .allocate({ productId: local.id, siteId: siteB, pathway: Pathway.SAVERS, units: 1, source: LISTING('y') })
      .catch((e: unknown) => e);
    expect(codeOf(wrongSite)).toBe('SAVERS_FORBIDDEN_SITE');

    await prisma.product.update({ where: { id: local.id }, data: { archivedAt: new Date() } });
    const archived = await stock
      .allocate({ productId: local.id, siteId: siteA, pathway: Pathway.SAVERS, units: 1, source: LISTING('z') })
      .catch((e: unknown) => e);
    expect(archived).toBeInstanceOf(NotFoundException);
  });

  it('the database refuses a SITE product without a site (CHECK constraint)', async () => {
    await expect(
      prisma.product.create({
        data: {
          organisationId: orgId,
          scope: ProductScope.SITE,
          kind: ProductKind.ITEM,
          name: 'Orphan',
          description: 'x',
          categoryKey: 'OTHER',
          foodType: FoodType.INGREDIENT,
          storage: StorageKind.AMBIENT,
        },
      }),
    ).rejects.toThrow(/products_scope_site_check/);
  });
});

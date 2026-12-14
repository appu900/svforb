/**
 * S7a checkout under load against the local test DB: E1 (20 buyers racing for 5 units → exactly 5 orders, never
 * oversold), the reservation counts invariant, and the order reference collision retry (R-ORD-11).
 */
import { Consumer, OrgType, SaversListingStatus, StockReservationStatus } from '@prisma/client';
import { seedSavers } from '../../prisma/seed-savers';
import { ConsumerContextService } from '../../src/modules/internal-api/consumer-context.service';
import * as references from '../../src/modules/marketplace-core/orders/order-reference';
import { CheckoutService } from '../../src/modules/savers/checkout/checkout.service';
import { CheckoutInput } from '../../src/modules/savers/checkout/checkout.types';
import { createOrganisation, createSite, truncateSavers, truncateTables } from '../utils/db';
import { insertListing } from './utils/listing-factory';
import { createSaversApp, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');
const HERE = { lat: -37.8396, lng: 144.9924 };
const ref = (n: number) => `usr_${n.toString(16).padStart(24, '0')}`;

describe('S7a checkout concurrency (local test DB)', () => {
  let t: SaversTestApp;
  let siteId: number;
  let orgId: number;
  let listingId: string;
  const service = () => t.app.get(CheckoutService);
  const consumer = (n: number): Promise<Consumer> => t.app.get(ConsumerContextService).resolve(ref(n), `Buyer ${n}`);
  const input = (quantity = 1): CheckoutInput => ({
    siteRef: `site_${siteId}`,
    lines: [{ listingId, quantity }],
    fulfilmentType: 'SELF_COLLECT',
    termsAccepted: true,
    saveCard: false,
    expectedTotalMinor: 600 * quantity,
  });
  const key = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    t.clock.at = NOW;
    t.payments.fakeReset();
    await truncateSavers(t.prisma);
    await truncateTables(t.prisma, ['audit_logs', 'org_subscriptions', 'site_accesses', 'users', 'organisations', 'sites']);
    await seedSavers(t.prisma);
    await t.prisma.market.update({ where: { code: 'NZ' }, data: { status: 'DRAFT' } });
    orgId = (await createOrganisation(t.prisma, { organizationType: OrgType.BUSINESS_SINGLE, region: 'AU' })).id;
    siteId = (await createSite(t.prisma, orgId, { name: 'South Yarra', marketCode: 'AU', timezone: 'Australia/Melbourne', latitude: HERE.lat, longitude: HERE.lng })).id;
    await t.prisma.saversSite.create({ data: { organisationId: orgId, siteId } });
    listingId = (await insertListing(t.prisma, { organisationId: orgId, siteId, lat: HERE.lat, lng: HERE.lng, quantityTotal: 5 })).publicId;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('E1: 20 parallel checkouts for 5 units → 5 orders, 15 SAVERS_INSUFFICIENT_STOCK, never oversold', async () => {
    const buyers = await Promise.all(Array.from({ length: 20 }, (_, i) => consumer(i + 1)));
    const results = await Promise.allSettled(buyers.map((c, i) => service().checkout(c, key(i + 1), input())));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(5);
    expect(refused).toHaveLength(15);
    for (const r of refused) expect((r.reason as { getResponse(): { code: string } }).getResponse().code).toBe('SAVERS_INSUFFICIENT_STOCK');

    const l = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: listingId } });
    expect(l).toMatchObject({ quantityReserved: 5, quantitySold: 0, status: SaversListingStatus.SOLD_OUT });
    const held = await t.prisma.stockReservation.aggregate({ _sum: { units: true }, where: { listingId: l.id, status: StockReservationStatus.HELD } });
    expect(held._sum.units).toBe(5);
    expect(await t.prisma.saversOrder.count()).toBe(5);
    expect(new Set((await t.prisma.saversOrder.findMany({ select: { reference: true } })).map((o) => o.reference)).size).toBe(5);
  });

  it('E1 with mixed quantities: total reserved never exceeds the listing', async () => {
    const buyers = await Promise.all(Array.from({ length: 12 }, (_, i) => consumer(i + 100)));
    await Promise.allSettled(buyers.map((c, i) => service().checkout(c, key(i + 100), input((i % 3) + 1))));
    const l = await t.prisma.saversListing.findUniqueOrThrow({ where: { publicId: listingId } });
    const ordered = await t.prisma.saversOrderLine.aggregate({ _sum: { quantity: true }, where: { listingId: l.id } });
    expect(l.quantityReserved).toBe(ordered._sum.quantity);
    expect(l.quantityReserved).toBeLessThanOrEqual(5);
    expect(l.quantityTotal - l.quantityReserved).toBeGreaterThanOrEqual(0);
  });

  it('R-ORD-11: a reference already in use is never reused; checkout picks another', async () => {
    const first = await service().checkout(await consumer(1), key(1), input());
    const spy = jest.spyOn(references, 'generateOrderReference').mockReturnValueOnce(first.reference).mockReturnValueOnce('SV-ABCDEF');
    const second = await service().checkout(await consumer(2), key(2), input());
    expect(spy).toHaveBeenCalled();
    expect(second.reference).toBe('SV-ABCDEF');
  });
});

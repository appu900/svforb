import { FakePaymentProvider } from '../../src/modules/payments/fake-payment.provider';
import { PAYMENT_PROVIDER } from '../../src/modules/payments/payment-provider.interface';
import { PaymentEventsHub } from '../../src/modules/payments/webhooks/payment-events.hub';
import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, TestBusiness, adminToken, api, approve, business, confirmedOrder, createSellMoreApp, finishedOrder, publishedListing, resetSellMore, runJob, setNow } from './utils/sell-more-app';

/** 1 Feb 2027, 03:00 Melbourne: January has ended. */
const FEBRUARY = new Date('2027-01-31T16:00:00Z');
const DAY = 86_400_000;

describe('SM8 charging', () => {
  let t: SaversTestApp;
  let seller: TestBusiness;
  let buyer: TestBusiness;
  let sell: ReturnType<typeof api>;
  let pay: FakePaymentProvider;

  beforeAll(async () => {
    t = await createSellMoreApp();
    pay = t.app.get<FakePaymentProvider>(PAYMENT_PROVIDER);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetSellMore(t);
    setNow(t, NOW);
    pay.serviceInvoices.clear();
    pay.serviceInvoiceOutcome = 'succeeded';
    pay.failInvoices = false;
    pay.crashAfterPayment = false;
    seller = await business(t, { name: 'Fresh Valley Dairy' });
    await approve(t, seller);
    buyer = await business(t, { name: 'Green Leaf Catering' });
    await approve(t, buyer, { seller: false });
    sell = api(t, seller.token);
  });
  const charges = () => t.prisma.sellMoreCharge.findMany({ orderBy: { id: 'asc' } });
  const invoices = () => [...pay.serviceInvoices.values()];
  const collect = () => runJob(t, 'fees.collect');
  const monthEnd = () => runJob(t, 'fees.month-end');
  /** A January order with this many cartons at $12. */
  const sale = async (cartons: number) => {
    const { listing } = await publishedListing(t, seller, { availableUntil: '2027-01-10' });
    setNow(t, '2027-01-05T00:00:00Z');
    return finishedOrder(t, seller, buyer, listing.id, { quantity: cartons, expectedGoodsMinor: cartons * 1200 });
  };

  it('T13: commission once per order, with GST, whatever runs twice', async () => {
    await sale(40);
    await Promise.all([collect(), collect(), collect()]);
    await collect();
    expect(await charges()).toMatchObject([{ kind: 'COMMISSION', status: 'PAID', amountMinor: 4800, taxMinor: 480, totalMinor: 5280, month: '2027-01' }]);
    expect(invoices()).toMatchObject([{ status: 'PAID', totalMinor: 5280, payments: 1 }]);
    expect((await sell.get('/sell-more/orders?role=SELLER&tab=COMPLETED')).body.rows[0].commission.state).toBe('CHARGED');
    await runJob(t, 'fees.check');
  });

  it.each([
    [50, 6000, 3900],
    [0, 0, 9900],
    [200, 24000, 0],
  ])('T14: %i cartons in January → $%i + top-up %i, once', async (cartons, commission, topUp) => {
    if (cartons) await sale(cartons);
    setNow(t, FEBRUARY);
    await Promise.all([monthEnd(), monthEnd()]);
    await monthEnd();
    const rows = await charges();
    expect(rows.filter((c) => c.kind === 'COMMISSION').reduce((n, c) => n + c.amountMinor, 0)).toBe(commission);
    expect(rows.filter((c) => c.kind === 'TOP_UP').map((c) => c.amountMinor)).toEqual(topUp ? [topUp] : []);
    expect((await sell.get('/sell-more/fees?month=2027-01')).body).toMatchObject({ commissionMinor: commission, monthlyFeeMinor: 9900, topUpMinor: topUp, covered: topUp === 0, closed: true });
  });

  it('no fee in the month of approval, for buyers, or once the module was off all month', async () => {
    setNow(t, '2027-01-01T00:00:00Z');
    await monthEnd();
    expect(await charges()).toHaveLength(0);
    await t.prisma.orgModule.updateMany({ where: { organisationId: seller.org.id }, data: { enabled: false, updatedAt: new Date('2026-12-20T00:00:00Z') } });
    setNow(t, FEBRUARY);
    await monthEnd();
    expect(await charges()).toHaveLength(0);
    // Back on in February: January stays free, February is billed.
    await t.prisma.orgModule.updateMany({ where: { organisationId: seller.org.id }, data: { enabled: true, updatedAt: new Date(FEBRUARY) } });
    await monthEnd();
    expect(await charges()).toHaveLength(0);
    setNow(t, '2027-03-02T00:00:00Z');
    await monthEnd();
    expect(await charges()).toMatchObject([{ kind: 'TOP_UP', month: '2027-02', amountMinor: 9900 }]);
  });

  it('switching off what is already off doesn’t start a new month', async () => {
    const admin = api(t, (await adminToken(t)).token);
    const since = new Date('2026-12-20T00:00:00Z');
    await t.prisma.orgModule.updateMany({ where: { organisationId: seller.org.id }, data: { enabled: false, updatedAt: since } });
    await admin.put(`/admin/organisations/${seller.org.id}/modules`, { org: { SELL_MORE: false }, reason: 'Again' }).expect(200);
    expect(await t.prisma.orgModule.findFirst({ where: { organisationId: seller.org.id, module: 'SELL_MORE' } })).toMatchObject({ enabled: false, updatedAt: since });
  });

  it('R-SM-FEE-08: refused after 1, 3 and 7 days → listings paused, orders carry on; paying brings them back', async () => {
    const { listing } = await publishedListing(t, seller, { availableUntil: '2027-01-10' });
    const running = await confirmedOrder(t, seller, buyer, listing.id);
    await finishedOrder(t, seller, buyer, listing.id);
    pay.serviceInvoiceOutcome = 'declined';
    const status = async () => (await charges())[0].status;
    for (const [day, expected] of [[0, 'RETRYING'], [1, 'RETRYING'], [2, 'RETRYING'], [3, 'RETRYING'], [7, 'FAILED']] as const) {
      setNow(t, new Date(NOW.getTime() + day * DAY));
      await collect();
      expect(await status()).toBe(expected);
    }
    expect((await charges())[0].attempts).toBe(4);
    const live = async () => (await sell.get(`/sell-more/listings/${listing.id}`)).body;
    expect(await live()).toMatchObject({ status: 'PAUSED', pauseReason: 'FEES_OVERDUE' });
    await sell.post(`/sell-more/orders/${running.id}/collected`, { version: running.version }).expect(200);
    expect(await t.prisma.sellMoreNotice.count({ where: { type: { in: ['SELL_MORE_CHARGE_FAILED', 'SELL_MORE_LISTINGS_PAUSED'] } } })).toBe(5);

    expect((await sell.post('/sell-more/fees/pay-now').expect(200)).body.overdueMinor).toBe(5280);
    pay.serviceInvoiceOutcome = 'succeeded';
    await t.app.get(PaymentEventsHub).paymentMethodSaved(seller.org.id);
    expect(await status()).toBe('PAID');
    expect((await live()).status).toBe('LIVE');
    expect(invoices()).toHaveLength(1);
  });

  it('the answer from Stripe is lost: the next run finds the payment and doesn’t charge again', async () => {
    await sale(40);
    pay.crashAfterPayment = true;
    await collect();
    expect((await charges())[0].status).toBe('SCHEDULED');
    await collect();
    expect((await charges())[0].status).toBe('PAID');
    expect(invoices()).toMatchObject([{ payments: 1 }]);
  });

  it('enterprise: one emailed invoice for the month, no card needed', async () => {
    await t.prisma.sellMoreOrgTerm.create({ data: { organisationId: seller.org.id, invoicedMonthly: true, effectiveFrom: new Date('2026-01-01'), reason: 'Contract' } });
    await sale(50);
    await collect();
    expect(invoices()).toHaveLength(0);
    setNow(t, FEBRUARY);
    await monthEnd();
    await monthEnd();
    expect(invoices()).toMatchObject([{ status: 'OPEN', amountMinor: 9900, input: { collect: { by: 'EMAIL' } } }]);
    expect(invoices()[0].input.lines).toHaveLength(2);
    invoices()[0].status = 'PAID';
    await t.app.get(PaymentEventsHub).dispatchServiceInvoice(invoices()[0].id);
    expect((await charges()).map((c) => c.status)).toEqual(['PAID', 'PAID']);
  });

  it('an unpaid monthly invoice counts as one missed payment, whatever is on it', async () => {
    await t.prisma.sellMoreOrgTerm.create({ data: { organisationId: seller.org.id, invoicedMonthly: true, effectiveFrom: new Date('2026-01-01'), reason: 'Contract' } });
    await sale(50);
    setNow(t, FEBRUARY);
    await monthEnd();
    const due = (await t.prisma.sellMoreCharge.findFirstOrThrow({ where: { nextTryAt: { not: null } } })).nextTryAt as Date;
    setNow(t, new Date(due.getTime() + 60_000));
    await collect();
    expect((await charges()).map((c) => [c.status, c.attempts])).toEqual([['RETRYING', 1], ['RETRYING', 1]]);
    expect(await t.prisma.sellMoreChargeAttempt.count()).toBe(2);
  });

  it('a fee that is being waived stays off the monthly invoice', async () => {
    await t.prisma.sellMoreOrgTerm.create({ data: { organisationId: seller.org.id, invoicedMonthly: true, effectiveFrom: new Date('2026-01-01'), reason: 'Contract' } });
    await sale(50);
    const [commission] = await charges();
    setNow(t, FEBRUARY);
    await t.prisma.sellMoreCharge.update({ where: { id: commission.id }, data: { lockedAt: new Date(FEBRUARY) } });
    await monthEnd();
    expect(invoices()).toMatchObject([{ amountMinor: 3900 }]);
    expect(await t.prisma.sellMoreCharge.findUnique({ where: { id: commission.id } })).toMatchObject({ status: 'INVOICED', providerInvoiceId: null });
    expect(await t.prisma.sellMoreCharge.count({ where: { lockedAt: { not: null } } })).toBe(1);
  });

  it('a credit that reached Stripe but not the database is recorded, not given twice', async () => {
    const admin = api(t, (await adminToken(t)).token);
    await sale(40);
    await collect();
    const [c] = await charges();
    const pay = t.app.get<FakePaymentProvider>(PAYMENT_PROVIDER);
    const tax = { marketCode: 'AU', name: 'GST', rateBps: 1000 };
    await pay.creditServiceInvoice({ invoiceId: c.providerInvoiceId ?? '', amountMinor: 1000, tax, idempotencyKey: `sell-more:credit:${c.id}:0` });
    const again = await admin.post(`/admin/sell-more/charges/${c.publicId}/credit`, { reason: 'Goodwill', amountMinor: 2000 }).expect(409);
    expect(again.body.code).toBe('SELL_MORE_WRONG_STATUS');
    expect(await charges()).toMatchObject([{ creditedMinor: 1000, lockedAt: null }, { kind: 'CREDIT', amountMinor: -1000 }]);
    expect(invoices()[0].creditedMinor).toBe(1100);
  });

  it('Saveful can waive what is open and credit what is paid, with a reason and never too much', async () => {
    const admin = api(t, (await adminToken(t)).token);
    await sale(40);
    const [c] = await charges();
    const url = `/admin/sell-more/charges/${c.publicId}`;
    expect((await admin.post(`${url}/credit`, { reason: 'Goodwill' }).expect(409)).body.code).toBe('SELL_MORE_WRONG_STATUS');
    await collect();
    expect((await admin.post(`${url}/credit`, { reason: '' }).expect(400)).body.code).toBe('SELL_MORE_REASON_REQUIRED');
    await admin.post(`${url}/credit`, { reason: 'Goodwill', amountMinor: 1000 }).expect(200);
    expect((await admin.post(`${url}/credit`, { reason: 'Goodwill', amountMinor: 4000 }).expect(400)).body.code).toBe('SELL_MORE_INVALID_PRICE');
    expect(await charges()).toMatchObject([{ creditedMinor: 1000 }, { kind: 'CREDIT', amountMinor: -1000, totalMinor: -1100 }]);
    expect((await admin.post(`${url}/waive`, { reason: 'Goodwill' }).expect(409)).body.code).toBe('SELL_MORE_WRONG_STATUS');
    await sell.get('/admin/sell-more/charges').expect(403);
  });
});

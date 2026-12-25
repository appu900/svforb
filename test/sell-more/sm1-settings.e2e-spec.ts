import { FeeType, ModuleKey } from '@prisma/client';
import { FeeRuleService } from '../../src/modules/marketplace-core/fees/fee-rule.service';
import { SellMoreSettingsService } from '../../src/modules/sell-more/settings/sell-more-settings.service';
import { SaversTestApp } from '../savers/utils/savers-app';
import { NOW, adminToken, api, business, createSellMoreApp, resetSellMore } from './utils/sell-more-app';

const TIERS = [
  { upToMinor: 500_000, rateBps: 1000 },
  { upToMinor: 2_000_000, rateBps: 750 },
  { upToMinor: null, rateBps: 500 },
];

describe('SM1 fees and settings', () => {
  let t: SaversTestApp;
  let admin: ReturnType<typeof api>;

  beforeAll(async () => {
    t = await createSellMoreApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.clock.at = NOW;
    await resetSellMore(t);
    admin = api(t, (await adminToken(t)).token);
  });

  it('only platform admins', async () => {
    const b = await business(t);
    for (const path of ['/admin/sell-more/markets', '/admin/sell-more/markets/AU/history', '/admin/sell-more/overrides']) {
      await api(t, b.token).get(path).expect(403);
    }
    await api(t, b.token).post('/admin/sell-more/markets/AU/settings', { effectiveFrom: '2027-01-01', reason: 'cheaper', monthlyFeeMinor: 0 }).expect(403);
  });

  it('R-SM-FEE-01 no active rate → SELL_MORE_FEE_NOT_SET, never the Savers 20%', async () => {
    await t.prisma.feeSchedule.updateMany({ where: { module: ModuleKey.SELL_MORE }, data: { effectiveFrom: null } });
    const b = await business(t);
    const settings = t.app.get(SellMoreSettingsService);
    await expect(settings.commission(b.org.id, 'AU', NOW)).rejects.toMatchObject({ code: 'SELL_MORE_FEE_NOT_SET' });
    expect(await t.app.get(FeeRuleService).resolve({ organisationId: b.org.id, module: ModuleKey.SELL_MORE, feeType: FeeType.COMMISSION, marketCode: 'AU', at: NOW })).toBeNull();
  });

  it('R-SM-FEE-13 plans tiers from tomorrow; today keeps 10%', async () => {
    const res = await admin
      .post('/admin/sell-more/markets/AU/settings', { effectiveFrom: '2026-12-14', reason: 'Volume tiers', commission: { calc: 'TIERED', tiers: TIERS }, minimumOrderMinor: 30_000 })
      .expect(201);
    expect(res.body.current).toMatchObject({ commission: { calc: 'FLAT', rateBps: 1000 }, minimumOrderMinor: 25_000, exampleOrder: { goodsMinor: 800_000, commissionMinor: 80_000 } });
    expect(res.body.scheduled).toHaveLength(1);
    expect(res.body.scheduled[0]).toMatchObject({ commission: { calc: 'TIERED' }, minimumOrderMinor: 30_000, savingLimitPercent: 70, monthlyFeeMinor: 9900, exampleOrder: { commissionMinor: 72_500 } });

    const history = await admin.get('/admin/sell-more/markets/AU/history').expect(200);
    expect(history.body.rows[0]).toMatchObject({ reason: 'Volume tiers', changes: { minimumOrderMinor: { from: 25_000, to: 30_000 }, commission: { to: { calc: 'TIERED' } } } });
  });

  it.each([
    ['today', { effectiveFrom: '2026-12-13', reason: 'too soon', monthlyFeeMinor: 1 }, 'SELL_MORE_INVALID_DATES'],
    ['a date that does not exist', { effectiveFrom: '2027-02-30', reason: 'bad date', monthlyFeeMinor: 1 }, 'SELL_MORE_INVALID_DATES'],
    ['no reason', { effectiveFrom: '2027-01-01', reason: ' ', monthlyFeeMinor: 1 }, 'SELL_MORE_REASON_REQUIRED'],
    ['open last tier missing', { effectiveFrom: '2027-01-01', reason: 'tiers', commission: { calc: 'TIERED', tiers: [{ upToMinor: 100, rateBps: 1 }] } }, 'SELL_MORE_INVALID_PRICE'],
  ])('refuses %s', async (_label, body, code) => {
    const res = await admin.post('/admin/sell-more/markets/AU/settings', body).expect(400);
    expect(res.body.code).toBe(code);
  });

  it('refuses a second change on the same date', async () => {
    const body = { effectiveFrom: '2027-01-01', reason: 'New minimum', minimumOrderMinor: 30_000 };
    await admin.post('/admin/sell-more/markets/AU/settings', body).expect(201);
    await admin.post('/admin/sell-more/markets/AU/settings', { ...body, minimumOrderMinor: 40_000 }).expect(400);
  });

  it('an organisation deal of 0% and $0 beats the market, from its date', async () => {
    const b = await business(t, { name: 'Harvest Fresh Group' });
    await admin
      .post(`/admin/organisations/${b.org.id}/sell-more-terms`, { effectiveFrom: '2027-01-01', reason: 'Launch partner', monthlyFeeMinor: 0, commission: { calc: 'FLAT', rateBps: 0 }, invoicedMonthly: true })
      .expect(201);
    const settings = t.app.get(SellMoreSettingsService);
    expect((await settings.terms(b.org.id, 'AU', NOW))?.terms).toMatchObject({ commission: { rateBps: 1000 }, monthlyFeeMinor: 9900, invoicedMonthly: false });
    expect((await settings.terms(b.org.id, 'AU', new Date('2027-01-02T00:00:00Z')))?.terms).toMatchObject({ commission: { rateBps: 0 }, monthlyFeeMinor: 0, invoicedMonthly: true });
    const overrides = await admin.get('/admin/sell-more/overrides').expect(200);
    expect(overrides.body.rows).toEqual([expect.objectContaining({ organisationId: b.org.id, name: 'Harvest Fresh Group', reason: 'Launch partner' })]);
    const audit = await t.prisma.auditLog.findFirst({ where: { organisationId: b.org.id, action: 'sell_more.terms_set' } });
    expect(audit?.newValue).toMatchObject({ reason: 'Launch partner', monthlyFeeMinor: 0 });
  });

  it('the old agreement route feeds the same rates', async () => {
    const b = await business(t);
    await admin
      .post(`/admin/organisations/${b.org.id}/prices`, {
        effectiveFrom: '2027-01-01',
        reason: 'Agreement',
        sellMoreAgreement: { monthlyFeeMinor: 5000, creditAgainstCommission: true, commissionBps: 800, onboardingFeeMinor: 0 },
      })
      .expect(201);
    const terms = await t.app.get(SellMoreSettingsService).terms(b.org.id, 'AU', new Date('2027-01-05T00:00:00Z'));
    expect(terms?.terms).toMatchObject({ commission: { calc: 'FLAT', rateBps: 800 }, monthlyFeeMinor: 5000 });
  });

  it('adds a market as a draft', async () => {
    const res = await admin.post('/admin/sell-more/markets', { code: 'NZ', name: 'New Zealand', currency: 'NZD', taxName: 'GST', taxRateBps: 1500, timezone: 'Pacific/Auckland', reason: 'Next market' }).expect(201);
    expect(res.body).toMatchObject({ code: 'NZ', status: 'NOT_SET_UP', current: null });
    await t.prisma.market.delete({ where: { code: 'NZ' } });
  });
});

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { domainForPath, isNoCachePath } from '../../infra/http-cache/http-cache.domains';
import { siteMarketFields } from '../marketplace-core/markets/site-market';
import { MarketplaceEnabledGuard } from '../savers/marketplace-enabled.guard';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { SELL_MORE_ERROR_KEYS, sellMoreError } from './sell-more.errors';
import { SellMoreEnabledGuard } from './sell-more-enabled.guard';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });

describe('SM0 groundwork', () => {
  const env = { savers: process.env.SAVERS_ENABLED, sellMore: process.env.SELL_MORE_ENABLED };
  afterEach(() => {
    for (const [key, value] of [['SAVERS_ENABLED', env.savers], ['SELL_MORE_ENABLED', env.sellMore]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const set = (savers: string, sellMore: string) => {
    process.env.SAVERS_ENABLED = savers;
    process.env.SELL_MORE_ENABLED = sellMore;
  };
  const open = (guard: { canActivate(): boolean }) => {
    try {
      return guard.canActivate();
    } catch (err) {
      expect((err as { getStatus(): number }).getStatus()).toBe(404);
      return false;
    }
  };

  it.each([
    ['false', 'false', { sellMore: false, shared: false, savers: false }],
    ['false', 'true', { sellMore: true, shared: true, savers: false }],
    ['true', 'false', { sellMore: false, shared: true, savers: true }],
    ['true', 'true', { sellMore: true, shared: true, savers: true }],
  ])('switches: savers=%s sellMore=%s', (savers, sellMore, want) => {
    set(savers, sellMore);
    expect(open(new SellMoreEnabledGuard())).toBe(want.sellMore);
    expect(open(new MarketplaceEnabledGuard())).toBe(want.shared);
    expect(open(new SaversEnabledGuard())).toBe(want.savers);
  });

  it('Sell More is on unless it is switched off', () => {
    delete process.env.SELL_MORE_ENABLED;
    expect(open(new SellMoreEnabledGuard())).toBe(true);
    for (const [value, on] of [['', true], ['true', true], [' TRUE ', true], ['false', false], ['0', false], ['off', false], ['flase', false]] as const) {
      process.env.SELL_MORE_ENABLED = value;
      expect([value, open(new SellMoreEnabledGuard())]).toEqual([value, on]);
    }
  });

  it('errors: every code in CONTRACT §D exists, with its status, and nothing extra', () => {
    const contract = readFileSync(resolve(__dirname, '../../../docs/savers/sell-more/CONTRACT.md'), 'utf8');
    const section = contract.slice(contract.indexOf('## D. Error codes'), contract.indexOf('## E.'));
    const expected = new Map<string, number>();
    for (const line of section.split('\n')) {
      const status = /^\| (\d{3}) \|/.exec(line)?.[1];
      if (status) for (const m of line.matchAll(/`(SELL_MORE_[A-Z_]+)`/g)) expected.set(m[1], Number(status));
    }
    const actual = new Map(SELL_MORE_ERROR_KEYS.map((k) => [`SELL_MORE_${k}`, sellMoreError(k).getStatus()]));
    expect([...actual].sort()).toEqual([...expected].sort());
    expect(sellMoreError('EXPIRED', null, { orderId: 'x' }).getResponse()).toMatchObject({
      statusCode: 409,
      code: 'SELL_MORE_EXPIRED',
      details: { orderId: 'x' },
    });
  });

  it('reads are never cached; writes refresh the shared stock and product data', () => {
    for (const path of ['/api/v1/sell-more/market', '/api/v1/admin/sell-more/overview']) {
      expect(isNoCachePath(path)).toBe(true);
      expect(domainForPath(path)).toBe('savers');
    }
    expect(isNoCachePath('/api/v1/savers/products')).toBe(false);
  });

  it('marketplace-core and savers never import from sell-more', () => {
    for (const dir of ['../marketplace-core', '../savers']) {
      const offenders = files(resolve(__dirname, dir)).filter((f) => /from '[^']*\/sell-more\//.test(readFileSync(f, 'utf8')));
      expect(offenders).toEqual([]);
    }
  });

  describe('siteMarketFields', () => {
    const db = (codes: string[]) =>
      ({ market: { findUnique: ({ where }: { where: { code: string } }) => Promise.resolve(codes.includes(where.code) ? { code: where.code } : null) } }) as never;

    it.each([
      ['AU region, postcode', { region: 'AU', address: '1 Test St', postcode: '3175' }, { marketCode: 'AU', state: 'VIC' }],
      ['AU region, state in address', { region: 'AU', address: '1 Test St, Sydney NSW 2000' }, { marketCode: 'AU', state: 'NSW' }],
      ['no region, Australian address', { region: null, address: '5 High St, Perth WA 6000' }, { marketCode: 'AU', state: 'WA' }],
      ['no region, only a postcode', { region: null, address: 'Somewhere', postcode: '3175' }, { marketCode: null, state: null }],
      ['other region', { region: 'IN', address: '1 MG Road', postcode: '5600' }, { marketCode: null, state: null }],
    ] as const)('%s', async (_name, loc, want) => {
      expect(await siteMarketFields(db(['AU']), loc)).toEqual(want);
    });

    it('a missing market row never blocks a sign-up', async () => {
      expect(await siteMarketFields(db([]), { region: 'AU', address: 'x', postcode: '3000' })).toEqual({ marketCode: null, state: 'VIC' });
    });
  });
});

import { Pathway, Prisma } from '@prisma/client';
import { buildSummary } from '../stock/stock.service';
import { SAVERS_CATEGORIES, allergenOptions } from '../taxonomy.constants';
import { standardImages } from './taxonomy.service';

describe('Savers taxonomy helpers', () => {
  it('has the nine SPEC §5.4 categories in B05C.1 order', () => {
    expect(SAVERS_CATEGORIES.map((c) => c.label)).toEqual([
      'Sandwiches & Wraps',
      'Bakery',
      'Fruit & Vegetables',
      'Dairy & Eggs',
      'Meat & Seafood',
      'Prepared Meals',
      'Pantry & Dry Goods',
      'Drinks',
      'Other',
    ]);
  });

  it('upper-cases market allergen keys and keeps labels', () => {
    expect(allergenOptions([{ key: 'tree_nuts', label: 'Tree nuts' }])).toEqual([{ key: 'TREE_NUTS', label: 'Tree nuts' }]);
  });

  it('lists standard images only for categories with a configured key (fallback none)', () => {
    expect(standardImages({}, 'https://b.s3.r.amazonaws.com')).toEqual([]);
    expect(standardImages({ BAKERY: 'savers/standard/bakery.jpg' }, 'https://b.s3.r.amazonaws.com')).toEqual([
      { categoryKey: 'BAKERY', url: 'https://b.s3.r.amazonaws.com/savers/standard/bakery.jpg' },
    ]);
  });
});

describe('buildSummary (B04C maths)', () => {
  const pathways = (entries: [Pathway, number][]) => new Map(entries);

  it('36 pots: 6 Savers, 24 Sell More, 0 Connect → 6 not listed, 6.12 kg', () => {
    expect(
      buildSummary(12, 36, pathways([[Pathway.SAVERS, 6], [Pathway.SELL_MORE, 24]]), new Prisma.Decimal('0.170')),
    ).toEqual({ siteId: 12, onHandUnits: 36, listedSavers: 6, listedSellMore: 24, offeredConnect: 0, notListed: 6, onHandKg: 6.12 });
  });

  it('untracked: listed counts only', () => {
    expect(buildSummary(12, null, pathways([[Pathway.CONNECT, 2]]), new Prisma.Decimal('1'))).toEqual({
      siteId: 12,
      onHandUnits: null,
      listedSavers: 0,
      listedSellMore: 0,
      offeredConnect: 2,
      notListed: null,
      onHandKg: null,
    });
  });

  it('MFC commitments reduce not listed; never below zero; no weight → no kg', () => {
    expect(buildSummary(1, 5, pathways([[Pathway.MFC, 3], [Pathway.SAVERS, 4]]), null)).toMatchObject({ notListed: 0, onHandKg: null });
  });
});

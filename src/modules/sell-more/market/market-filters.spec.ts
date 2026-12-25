import { readFilters } from './market-filters';

describe('readFilters', () => {
  it('reads every way a list can arrive', () => {
    const want = ['BAKERY', 'DAIRY_EGGS'];
    for (const raw of [{ 'category[]': want }, { category: want }, { category: 'BAKERY,DAIRY_EGGS' }]) expect(readFilters(raw).category).toEqual(want);
    expect(readFilters({ 'format[]': 'CARTON' }).format).toEqual(['CARTON']);
  });
  it('leaves out what it doesn’t know', () => {
    expect(readFilters({ category: ['X'], state: 'XX', sort: 'DROP TABLE', distanceKm: 'abc', storage: { a: 1 }, q: '  ' })).toEqual({ q: null, category: [], distanceKm: null, state: null, format: [], storage: [], delivery: [], sort: 'NEAREST' });
    expect(readFilters({ state: 'constructor' }).state).toBeNull();
  });
});

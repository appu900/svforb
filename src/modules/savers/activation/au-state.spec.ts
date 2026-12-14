import { siteState, stateFromPostcode } from './au-state';

describe('AU site state', () => {
  it.each([
    ['2000', 'NSW'],
    ['2600', 'ACT'],
    ['2620', 'NSW'],
    ['2913', 'ACT'],
    ['0800', 'NT'],
    ['3000', 'VIC'],
    ['4000', 'QLD'],
    ['5000', 'SA'],
    ['6000', 'WA'],
    ['7000', 'TAS'],
    ['200', 'ACT'],
  ])('postcode %s → %s', (postcode, state) => {
    expect(stateFromPostcode(postcode)).toBe(state);
  });

  it('rejects non-postcodes', () => {
    expect(stateFromPostcode('ABCD')).toBeNull();
    expect(stateFromPostcode('12345')).toBeNull();
    expect(stateFromPostcode(null)).toBeNull();
  });

  it('postcode column first, then the address abbreviation, name or trailing postcode', () => {
    expect(siteState({ postcode: '3000', address: '1 George St, Sydney NSW 2000' })).toBe('VIC');
    expect(siteState({ postcode: null, address: '1 George St, Sydney NSW 2000' })).toBe('NSW');
    expect(siteState({ postcode: null, address: '12 Smith St, Fitzroy, Victoria' })).toBe('VIC');
    expect(siteState({ postcode: null, address: '5 Queen St, Brisbane 4000, Australia' })).toBe('QLD');
    expect(siteState({ postcode: null, address: 'Somewhere without a state' })).toBeNull();
  });
});

import { cleanText, hasContactDetails, mentionsName } from './text-guard';

describe('contact details before an order is confirmed (R-SM-BUY-11)', () => {
  it.each([
    'Call me on 0412 345 678',
    '(03) 9555-0142 after 5',
    '+61 412 345 678',
    'ring 1300 123 456',
    'sam@freshvalley.com.au',
    'sam (at) freshvalley (dot) com',
    'sam at freshvalley dot com',
    'see www.freshvalley',
    'freshvalley.com.au has photos',
    'https://example.test/x',
  ])('refuses "%s"', (text) => expect(hasContactDetails(text)).toBe(true));

  it.each([
    'We can collect on Tuesday morning.',
    'Can 2 pallets be delivered to Geelong next Tuesday?',
    'Best before 2027-01-14, delivered 15/12/2026',
    'Pallets are 1165 x 1165 mm',
    'Is $7,600 for 20 pallets ok?',
    '800 cartons, 9,600 products',
  ])('allows "%s"', (text) => expect(hasContactDetails(text)).toBe(false));

  it('cleans text', () => {
    expect(cleanText('  hi\u0000 ')).toBe('hi');
    expect(cleanText('   ')).toBeNull();
    expect(cleanText('0412 345 678', { allowContact: true })).toBe('0412 345 678');
  });
});

describe('hidden names', () => {
  it.each([
    ['Yoghurt from FRESH valley-dairy', true],
    ['Greek Yoghurt 1 kg', false],
    ['Freshvalley', false],
  ])('%s → %s', (text, found) => expect(mentionsName(text, ['Fresh Valley Dairy Pty Ltd', null])).toBe(found));
});

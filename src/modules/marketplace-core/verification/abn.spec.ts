import { isValidAbn, normaliseAbn } from './abn';

describe('ABN checksum (R-ACT-03)', () => {
  it.each(['51 824 753 556', '51824753556', '53 004 085 616', '33 102 417 032', '83 914 571 673'])(
    'accepts valid ABN %s',
    (abn) => {
      expect(isValidAbn(abn)).toBe(true);
    },
  );

  it.each([
    ['wrong check digit', '51 824 753 557'],
    ['digits transposed', '15 824 753 556'],
    ['sequential digits', '12 345 678 901'],
    ['10 digits', '5182475355'],
    ['12 digits', '518247535560'],
    ['letters', '51 824 753 55A'],
    ['empty', ''],
    ['hyphens', '51-824-753-556'],
  ])('rejects %s (%s)', (_label, abn) => {
    expect(isValidAbn(abn)).toBe(false);
  });

  it('normalises spaces and refuses non-digits', () => {
    expect(normaliseAbn(' 51 824 753 556 ')).toBe('51824753556');
    expect(normaliseAbn('51-824-753-556')).toBeNull();
  });
});

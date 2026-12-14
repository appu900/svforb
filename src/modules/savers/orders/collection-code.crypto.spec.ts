import { ConfigService } from '@nestjs/config';
import { CollectionCodeCrypto } from './collection-code.crypto';
import { newOrderCopy } from '../notifications/savers-business-notifier';

const KEY = Buffer.alloc(32, 7).toString('base64');
const crypto = (env: Record<string, string | undefined>) => new CollectionCodeCrypto(new ConfigService(env));

describe('CollectionCodeCrypto (R-COL-02)', () => {
  const c = crypto({ SAVERS_CODE_ENC_KEY: KEY, SAVERS_CODE_HMAC_PEPPER: 'unit-test-pepper-0000' });

  it('generates six digits, leading zeros kept', () => {
    for (let i = 0; i < 200; i++) expect(c.generate()).toMatch(/^\d{6}$/);
  });

  it('encrypts with a fresh IV each time and decrypts back', () => {
    const a = c.encrypt('004821');
    const b = c.encrypt('004821');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1:')).toBe(true);
    expect(c.decrypt(a)).toBe('004821');
  });

  it('a tampered cipher text is refused', () => {
    const [v, iv, tag, body] = c.encrypt('123456').split(':');
    const flipped = Buffer.from(body, 'base64');
    flipped[0] ^= 1;
    expect(() => c.decrypt([v, iv, tag, flipped.toString('base64')].join(':'))).toThrow();
  });

  it('hash is a keyed HMAC: same code same hash, other pepper other hash', () => {
    expect(c.hash('123456')).toBe(c.hash('123456'));
    expect(c.hash('123456')).not.toBe(crypto({ SAVERS_CODE_ENC_KEY: KEY, SAVERS_CODE_HMAC_PEPPER: 'another-pepper-00000' }).hash('123456'));
  });

  it('missing or short keys fail loudly (never a weak default)', () => {
    expect(() => crypto({}).encrypt('1')).toThrow('SAVERS_CODE_ENC_KEY');
    expect(() => crypto({ SAVERS_CODE_ENC_KEY: Buffer.alloc(16).toString('base64') }).encrypt('1')).toThrow('32 bytes');
    expect(() => crypto({ SAVERS_CODE_HMAC_PEPPER: 'short' }).hash('1')).toThrow('SAVERS_CODE_HMAC_PEPPER');
  });
});

describe('newOrderCopy (SAVERS_NEW_ORDER, draft)', () => {
  it('shows #last4, units and the local collection start', () => {
    const copy = newOrderCopy({
      organisationId: 1, siteId: 2, orderId: 'ck1', reference: 'SV-7K4D2Q', units: 2,
      collectionStart: new Date('2026-11-30T04:00:00Z'), timezone: 'Australia/Melbourne',
    });
    expect(copy).toEqual({ title: 'New Saveful Savers order', body: '#4D2Q: 2 items, collection from Mon 3:00pm.' });
  });
});

import { ClaimsCacheManager, myClaimsKey, myClaimsPattern } from './claims.cachemanager';

describe('ClaimsCacheManager my-claims cache', () => {
  it('clears the same key it stores, so Your Pickups refreshes after a claim', async () => {
    const redis = {
      setJson: jest.fn().mockResolvedValue(undefined),
      deleteByPattern: jest.fn().mockResolvedValue(undefined),
    };
    const cache = new ClaimsCacheManager(redis as never);

    await cache.setMyClaims(3, 1, { claims: [] });
    await cache.invalidateMyClaims(3);

    const storedKey = redis.setJson.mock.calls[0][0] as string;
    const pattern = redis.deleteByPattern.mock.calls[0][0] as string;
    expect(storedKey).toBe(myClaimsKey(3, 1));
    expect(pattern).toBe(myClaimsPattern(3));
    const asRegex = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    expect(asRegex.test(storedKey)).toBe(true);
    expect(asRegex.test(myClaimsKey(13, 1))).toBe(false);
  });
});

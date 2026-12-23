import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../infra/redis/redis.service';

/** The charity's "my claims" (Your Pickups) cache. Other modules clear it with these. */
export const myClaimsKey = (orgId: number, page: number) => `claims:org:v5:${orgId}:p${page}`;
export const myClaimsPattern = (orgId: number) => `claims:org:v5:${orgId}:*`;

const K = {
  LISTING_CLAIMS: (listingId: number) => `claims:listing:${listingId}`,
  MY_CLAIMS:      myClaimsKey,
  // mirror keys from FoodListingCacheManager so claims can bust them
  LISTING_DETAIL: (id: number) => `listing:single:${id}`,
  RECENT_PAGE1:   () => `listing:recent:p1`,
} as const;

const TTL = {
  LISTING_CLAIMS: 60,
  MY_CLAIMS:      2 * 60,
} as const;

@Injectable()
export class ClaimsCacheManager {
  constructor(private readonly redis: RedisService) {}

  async getListingClaims<T>(listingId: number): Promise<T | null> {
    return this.redis.getJson<T>(K.LISTING_CLAIMS(listingId));
  }

  async setListingClaims<T>(listingId: number, data: T): Promise<void> {
    await this.redis.setJson(K.LISTING_CLAIMS(listingId), data, TTL.LISTING_CLAIMS);
  }

  async delListingClaims(listingId: number): Promise<void> {
    await this.redis.del(K.LISTING_CLAIMS(listingId));
  }

  async getMyClaims<T>(orgId: number, page: number): Promise<T | null> {
    return this.redis.getJson<T>(K.MY_CLAIMS(orgId, page));
  }

  async setMyClaims<T>(orgId: number, page: number, data: T): Promise<void> {
    await this.redis.setJson(K.MY_CLAIMS(orgId, page), data, TTL.MY_CLAIMS);
  }

  async invalidateMyClaims(orgId: number): Promise<void> {
    await this.redis.deleteByPattern(myClaimsPattern(orgId));
  }

  async invalidateListing(listingId: number): Promise<void> {
    await this.redis.del(K.LISTING_DETAIL(listingId));
  }

  async invalidateRecentPage1(): Promise<void> {
    await this.redis.del(K.RECENT_PAGE1());
  }

  /** Bust restaurant org listings (provider feedback / claim changes). */
  async invalidateOrgListings(orgId: number): Promise<void> {
    await this.redis.deleteByPattern(`listing:org:v3:${orgId}:*`);
  }

  /** Bust all nearby Available Food caches after claim mutations. */
  async invalidateAllNearby(): Promise<void> {
    await this.redis.deleteByPattern('listing:nearby:*');
  }

  async invalidateNearbySite(siteId: number): Promise<void> {
    await this.redis.deleteByPattern(`listing:nearby:${siteId}:*`);
  }
}

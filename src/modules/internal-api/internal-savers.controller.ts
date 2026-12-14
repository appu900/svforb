import { applyDecorators, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { DiscoveryService } from '../savers/discovery/discovery.service';
import { DISCOVER_DEFAULT_RADIUS_KM, GeoPoint } from '../savers/discovery/discovery.types';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { parseSiteRef } from '../savers/site-ref';
import { InternalHmacGuard } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import {
  SaversDiscoverQueryDto,
  SaversDiscoverResponseDto,
  SaversOfferDetailDto,
  SaversOfferQueryDto,
  SaversShopDto,
  SaversShopQueryDto,
  SaversSitesBatchDto,
  SaversSitesBatchResponseDto,
} from './internal-savers.dto';

const HMAC_HEADERS = [
  { name: 'X-Saveful-Key-Id', required: true, description: 'Key id from INTERNAL_HMAC_KEYS, e.g. SV1_2026A' },
  { name: 'X-Saveful-Timestamp', required: true, description: 'Unix ms; within ±300 s of server time' },
  { name: 'X-Saveful-Nonce', required: true, description: 'uuid, single use (10 min)' },
  { name: 'X-Saveful-Signature', required: true, description: 'hex HMAC-SHA256 of the canonical string (ARCHITECTURE §4)' },
  { name: 'X-Saveful-Consumer', required: false, description: '"usr_" + sv1 user id, for consumer-scoped calls' },
  { name: 'X-Saveful-Consumer-Name', required: false, description: 'First name, URI-encoded' },
];
export const ApiHmacHeaders = () => applyDecorators(...HMAC_HEADERS.map((h) => ApiHeader(h)));

function point(lat?: number, lng?: number): GeoPoint | null {
  return lat !== undefined && lng !== undefined ? { lat, lng } : null;
}

/**
 * sv1 → svforb consumer discovery (CONTRACT §C, S6). HMAC only (no JWT): see InternalHmacGuard. Never cached
 * (http-cache skips `/internal`), never behind the subscription gate. 404 while SAVERS_ENABLED is off.
 */
@ApiTags('Savers internal (sv1)')
@ApiSecurity('internal-hmac')
@ApiHmacHeaders()
@ApiResponse({ status: 401, description: 'INTERNAL_AUTH_INVALID: missing/unknown key, stale timestamp, bad signature, replayed nonce' })
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('SV1')
@SkipSubscriptionCheck()
export class InternalSaversController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get('discover')
  @ApiOperation({ summary: 'C02 discovery cards within a radius (R-DSC-01..04)' })
  @ApiResponse({ status: 200, type: SaversDiscoverResponseDto })
  discover(@Query() q: SaversDiscoverQueryDto) {
    const siteIds = q.siteRefs?.map(parseSiteRef).filter((id): id is number => id !== null);
    return this.discovery.discover({
      point: { lat: q.lat, lng: q.lng },
      radiusKm: q.radiusKm ?? DISCOVER_DEFAULT_RADIUS_KM,
      q: q.q,
      kind: q.kind,
      categories: q.categories,
      foodType: q.foodType,
      businessTypes: q.businessTypes,
      collection: q.collection ?? 'ANY',
      maxPriceMinor: q.maxPriceMinor,
      minSavingPct: q.minSavingPct,
      useBy: q.useBy ?? 'ANY',
      dietary: q.dietary,
      siteIds,
      sort: q.sort ?? 'NEAREST',
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 25,
    });
  }

  @Get('listings/:publicId')
  @ApiOperation({ summary: 'C06A/C06B offer detail' })
  @ApiResponse({ status: 200, type: SaversOfferDetailDto })
  @ApiResponse({ status: 404, description: 'SAVERS_LISTING_NOT_AVAILABLE: unknown, not live, sold out, ended, or market not live' })
  offer(@Param('publicId') publicId: string, @Query() q: SaversOfferQueryDto) {
    return this.discovery.offer(publicId, point(q.lat, q.lng));
  }

  @Get('sites/:siteRef')
  @ApiOperation({ summary: 'C15 shop detail and its live offers (ending soonest first)' })
  @ApiResponse({ status: 200, type: SaversShopDto })
  @ApiResponse({ status: 404, description: 'Unknown shop, not selling on Savers, or market not live' })
  async shop(@Param('siteRef') siteRef: string, @Query() q: SaversShopQueryDto) {
    const siteId = parseSiteRef(siteRef);
    const shop = siteId === null ? null : await this.discovery.shop(siteId, point(q.lat, q.lng), q.page ?? 1, q.pageSize ?? 25);
    if (!shop) throw new NotFoundException('Shop not found');
    return shop;
  }

  @Post('sites/batch')
  @HttpCode(200)
  @ApiOperation({ summary: 'C15 favourites: names and live offer counts for up to 100 shops' })
  @ApiResponse({ status: 200, type: SaversSitesBatchResponseDto })
  async sitesBatch(@Body() dto: SaversSitesBatchDto) {
    const ids = dto.siteRefs.map(parseSiteRef).filter((id): id is number => id !== null);
    return { rows: await this.discovery.shopSummaries(ids, point(dto.lat, dto.lng)) };
  }
}

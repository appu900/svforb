import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../../../common/guards/platform-admin.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import { SellMoreRateLimit } from '../common/rate-limit';
import type { SellMoreRequest } from '../common/sell-more-request';
import { actorOf, requireReason } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { sellMoreError } from '../sell-more.errors';
import { readFilters } from './market-filters';
import { FlagListDto, FlagSavingDto, QuoteDto, ResolveFlagDto, SavedSearchDto, SiteQueryDto, UpdateSavedSearchDto } from './market.dto';
import { SellMoreMarketService } from './market.service';
import { SellMoreSavedSearchesService } from './saved-searches.service';
import { SellMoreSavingFlagsService } from './saving-flags.service';

const whole = (v: unknown, fallback: number | null, max: number): number | null => {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
};

/** M11, M12, D10 (CONTRACT B.4). */
@ApiTags('Sell More marketplace')
@ApiBearerAuth('bearer')
@Controller('sell-more')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreMarketController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly market: SellMoreMarketService,
    private readonly searches: SellMoreSavedSearchesService,
    private readonly limit: SellMoreRateLimit,
  ) {}

  /** Read from the raw query: lists arrive as `category[]=…`, a key that no DTO property can have. */
  @Get('market')
  @ApiOperation({ summary: 'Search listings this business can buy' })
  @ApiQuery({ name: 'siteId', type: Number })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'category[]', required: false, isArray: true })
  @ApiQuery({ name: 'distanceKm', required: false, type: Number })
  @ApiQuery({ name: 'state', required: false })
  @ApiQuery({ name: 'format[]', required: false, isArray: true })
  @ApiQuery({ name: 'storage[]', required: false, isArray: true })
  @ApiQuery({ name: 'delivery[]', required: false, isArray: true })
  @ApiQuery({ name: 'sort', required: false, enum: ['NEAREST', 'PRICE_PER_KG', 'NEWEST', 'ENDING'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  async search(@Req() req: SellMoreRequest) {
    this.limit.hit('search', req.user.sub, 120);
    const query = req.query as Record<string, unknown>;
    const siteId = whole(query.siteId, null, Number.MAX_SAFE_INTEGER);
    if (siteId === null || siteId > 2_147_483_647) throw sellMoreError('NOT_FOUND', 'Choose the site you are buying for.');
    const shopper = await this.market.shopper(await this.access.caller(req.user), siteId);
    return this.market.search(shopper, readFilters(query), { page: whole(query.page, 1, 10_000) as number, pageSize: whole(query.pageSize, 25, 100) as number });
  }

  @Get('market/:id')
  @ApiOperation({ summary: 'One listing, as this buyer may see it' })
  async detail(@Req() req: SellMoreRequest, @Param('id') id: string, @Query() q: SiteQueryDto) {
    this.limit.hit('detail', req.user.sub, 120);
    return this.market.detail(await this.access.caller(req.user), id, q.siteId);
  }

  @Post('market/:id/quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'Totals and problems for a quantity, or for an offer' })
  async quote(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: QuoteDto) {
    this.limit.hit('quote', req.user.sub, 180);
    return this.market.quote(await this.access.caller(req.user), id, dto);
  }

  @Post('market/:id/flag-saving')
  @HttpCode(204)
  @ApiOperation({ summary: 'This saving looks wrong' })
  async flag(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: FlagSavingDto): Promise<void> {
    this.limit.hit('flag', req.user.sub, 10);
    await this.market.flagSaving(await this.access.caller(req.user), id, dto.note ?? null);
  }

  @Get('saved-searches')
  @ApiOperation({ summary: 'My saved searches' })
  async savedSearches(@Req() req: SellMoreRequest) {
    return this.searches.list(await this.access.caller(req.user));
  }

  @Post('saved-searches')
  @ApiOperation({ summary: 'Save a search, up to 20' })
  async saveSearch(@Req() req: SellMoreRequest, @Body() dto: SavedSearchDto) {
    return this.searches.create(await this.access.caller(req.user), dto, req.user.siteId ?? null);
  }

  @Patch('saved-searches/:id')
  @ApiOperation({ summary: 'Rename, change filters, or switch the daily alert' })
  async updateSearch(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: UpdateSavedSearchDto) {
    return this.searches.update(await this.access.caller(req.user), id, dto);
  }

  @Delete('saved-searches/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a saved search' })
  async removeSearch(@Req() req: SellMoreRequest, @Param('id') id: string): Promise<void> {
    await this.searches.remove(await this.access.caller(req.user), id);
  }
}

@ApiTags('Sell More admin')
@ApiBearerAuth('bearer')
@Controller('admin/sell-more/saving-flags')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard, PlatformAdminGuard)
@NoCache()
export class SellMoreSavingFlagsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: SellMoreSavingFlagsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Savings buyers say look wrong, oldest first' })
  list(@Query() q: FlagListDto) {
    return this.flags.list(q);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Hide the saving, or keep it' })
  async resolve(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: ResolveFlagDto) {
    return this.flags.resolve(id, dto.decision, requireReason(dto.reason), await actorOf(this.prisma, req));
  }
}

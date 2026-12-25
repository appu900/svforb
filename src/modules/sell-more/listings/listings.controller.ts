import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { CreateListingDto, ListingsQueryDto, PublishListingDto, UpdateListingDto, WholeLotPriceDto } from './listings.dto';
import { SellMoreListingsService } from './listings.service';

/** M04 to M08 (CONTRACT B.3). Every POST except `check` needs an Idempotency-Key. */
@ApiTags('Sell More listings')
@ApiBearerAuth('bearer')
@Controller('sell-more/listings')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreListingsController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly listings: SellMoreListingsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My listings, by tab, with counts' })
  async list(@Req() req: SellMoreRequest, @Query() q: ListingsQueryDto) {
    return this.listings.list(await this.access.caller(req.user), q);
  }

  @Post()
  @ApiOperation({ summary: 'Start a draft from a stock lot' })
  async create(@Req() req: SellMoreRequest, @Body() dto: CreateListingDto) {
    return this.listings.create(await this.access.caller(req.user), dto, req);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One listing' })
  async get(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.listings.get(await this.access.caller(req.user), id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Save any step of a draft, or change a public listing' })
  async update(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: UpdateListingDto) {
    return this.listings.update(await this.access.caller(req.user), id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a draft' })
  async remove(@Req() req: SellMoreRequest, @Param('id') id: string): Promise<void> {
    await this.listings.remove(await this.access.caller(req.user), id);
  }

  @Post(':id/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'M07: the five checks and the buyer’s view' })
  async check(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.listings.check(await this.access.caller(req.user), id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish a draft' })
  async publish(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: PublishListingDto) {
    return this.listings.publish(await this.access.caller(req.user), id, dto, req);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Hide the listing from buyers' })
  async pause(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.listings.pause(await this.access.caller(req.user), id, req);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Put a listing the seller paused back on sale' })
  async resume(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.listings.resume(await this.access.caller(req.user), id, req);
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiOperation({ summary: 'End the listing now; open requests and offers close' })
  async end(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.listings.end(await this.access.caller(req.user), id, req);
  }

  @Post(':id/whole-lot-price')
  @HttpCode(200)
  @ApiOperation({ summary: 'A new whole-lot price for what is left, or turn it off' })
  async wholeLotPrice(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: WholeLotPriceDto) {
    return this.listings.wholeLotPrice(await this.access.caller(req.user), id, dto, req);
  }
}

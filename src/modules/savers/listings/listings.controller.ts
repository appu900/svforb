import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import {
  SaversCloseListingDto,
  SaversCreateListingDto,
  SaversDonateListingDto,
  SaversRelistListingDto,
  SaversListingEstimateDto,
  SaversListingListQueryDto,
  SaversPublishListingDto,
  SaversUpdateListingDto,
} from './listings.dto';
import { ListingsService } from './listings.service';
import { RemainingService } from './remaining.service';
import { RecurringRulesService } from '../recurring/recurring-rules.service';
import { BulkListingsService } from './bulk-listings.service';
import { SaversBulkListingDto } from './bulk-listings.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_SHOW_NOTE = 'No-show units join only with noShowUnitsConfirmed: true, after the remaining units.';
const NOT_FOUND = 'Not found, other organisation, out of reach; charity/farmer/driver callers';
const GATE =
  'R-LST-10: SAVERS_NOT_ACTIVATED, SAVERS_TERMS_REQUIRED (400), SAVERS_MODULE_OFF, SAVERS_MARKET_NOT_LIVE (409), SAVERS_PAYOUT_NOT_READY (409)';

/**
 * Savers listings, B05–B10 (CONTRACT B.3). Anyone who may list at the site (owner, head office, site admin, staff)
 * can write; the view-only Enterprise Admin reads only (R-PERM-02). Publishing, resuming and editing a published
 * listing pass the R-LST-10 gate; the Savers module switch is part of it, checked for the listing's own site.
 * Counts change in the background, so nothing here is cached.
 */
@ApiTags('Savers listings')
@ApiBearerAuth('bearer')
@Controller('savers/listings')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversListingsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly listings: ListingsService,
    private readonly remainingFood: RemainingService,
    private readonly recurring: RecurringRulesService,
    private readonly bulkListings: BulkListingsService,
  ) {}

  @Post('estimate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Saving and "You receive about" for B06A/B06C (SPEC §5.3). No write' })
  @ApiResponse({ status: 200, description: '{ savingMinor, savingPct, estimatedBusinessShareMinor, commissionBps, estimatedFeeMinor }' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  @ApiResponse({ status: 409, description: 'SAVERS_MARKET_NOT_LIVE' })
  async estimate(@Req() req: SaversRequest, @Body() dto: SaversListingEstimateDto) {
    return this.listings.estimate(await this.policy.resolve(req.user), dto);
  }

  @Get()
  @ApiOperation({ summary: 'B09 listings by tab (ACTIVE incl. partially sold, SCHEDULED, PAUSED, SOLD_OUT, ENDED, DRAFT)' })
  @ApiResponse({ status: 200, description: '{ rows, pagination }' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  async list(@Req() req: SaversRequest, @Query() query: SaversListingListQueryDto) {
    return this.listings.list(await this.policy.resolve(req.user), query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'B10 listing detail with sold / reserved / withdrawn / remaining and derivedStatus' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async get(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.listings.get(await this.policy.resolve(req.user), id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a draft (B05/B06). Fields left out are taken from productId' })
  @ApiResponse({ status: 201, description: 'The draft, as GET /savers/listings/:id' })
  @ApiResponse({
    status: 400,
    description:
      'Validation; SAVERS_INVALID_PRICE, SAVERS_DISCOUNT_TOO_LOW, SAVERS_INVALID_QUANTITY, SAVERS_INVALID_WINDOW, SAVERS_WINDOW_AFTER_USE_BY',
  })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; saveAsProduct on a shared library product by a non-head-office role' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE; product not found' })
  @ApiResponse({ status: 409, description: 'SAVERS_MARKET_NOT_LIVE' })
  async create(@Req() req: SaversRequest, @Body() dto: SaversCreateListingDto) {
    return this.listings.create(await this.policy.resolve(req.user), dto);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish a draft (B07A/B07B): LIVE now or SCHEDULED until availableFrom' })
  @ApiResponse({ status: 200, description: 'The listing' })
  @ApiResponse({ status: 400, description: `SAVERS_DECLARATION_REQUIRED, SAVERS_TERMS_REQUIRED, rule codes as create, window already over. ${GATE}` })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY, SAVERS_NOT_ACTIVATED, SAVERS_MODULE_OFF' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'Not a draft; SAVERS_INSUFFICIENT_STOCK; SAVERS_MARKET_NOT_LIVE; SAVERS_PAYOUT_NOT_READY' })
  async publish(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversPublishListingDto) {
    return this.listings.publish(await this.policy.resolve(req.user), id, dto);
  }

  @Post('bulk')
  @HttpCode(200)
  @ApiOperation({ summary: 'S14b bulk list: saved products, one window, per-row price/qty/food date; each row published or not at all' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid; a retry with the same key and body returns the same result (other body → 409)' })
  @ApiResponse({ status: 200, description: '{ created: Listing[], errors: [{ index, code, message }] } (partial success)' })
  @ApiResponse({ status: 400, description: 'Validation (1–50 items); Idempotency-Key missing; SAVERS_DECLARATION_REQUIRED; SAVERS_TERMS_REQUIRED' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; SAVERS_NOT_ACTIVATED; SAVERS_MODULE_OFF (whole request)' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  @ApiResponse({ status: 409, description: 'SAVERS_IDEMPOTENCY_CONFLICT; still processing (retry); SAVERS_MARKET_NOT_LIVE; SAVERS_PAYOUT_NOT_READY (whole request)' })
  async bulk(@Req() req: SaversRequest, @Body() dto: SaversBulkListingDto, @Headers('idempotency-key') key: string | undefined) {
    if (!key || !UUID.test(key)) throw new BadRequestException('Idempotency-Key header (uuid) is required.');
    return this.bulkListings.bulk(await this.policy.resolve(req.user), dto, key.toLowerCase());
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'S14a: confirm a draft generated by a recurring rule (publishes it, same rules as publish)' })
  @ApiResponse({ status: 200, description: 'The listing, LIVE or SCHEDULED' })
  @ApiResponse({ status: 400, description: `SAVERS_DECLARATION_REQUIRED, SAVERS_TERMS_REQUIRED, rule codes, window already over. ${GATE}` })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY, SAVERS_NOT_ACTIVATED, SAVERS_MODULE_OFF' })
  @ApiResponse({ status: 404, description: `${NOT_FOUND}; a draft skipped (deleted) because its window ended unconfirmed` })
  @ApiResponse({ status: 409, description: 'Not a recurring draft awaiting confirmation; SAVERS_INSUFFICIENT_STOCK; SAVERS_MARKET_NOT_LIVE; SAVERS_PAYOUT_NOT_READY' })
  async confirm(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversPublishListingDto) {
    return this.recurring.confirm(await this.policy.resolve(req.user), id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'B10 Save Changes: price and quantity once published (R-LST-30); any field while a draft' })
  @ApiResponse({ status: 200, description: 'The listing' })
  @ApiResponse({ status: 400, description: `Rule codes; SAVERS_QTY_BELOW_COMMITTED. ${GATE}` })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY, SAVERS_NOT_ACTIVATED, SAVERS_MODULE_OFF' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'SAVERS_VERSION_CONFLICT; ended; SAVERS_INSUFFICIENT_STOCK' })
  async update(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversUpdateListingDto) {
    return this.listings.update(await this.policy.resolve(req.user), id, dto);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pause: hidden from customers, paid orders stay (R-LST-31)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'Not live, scheduled or sold out' })
  async pause(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.listings.pauseByCaller(await this.policy.resolve(req.user), id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Resume: re-checks activation, window and use-by (R-LST-31)' })
  @ApiResponse({ status: 400, description: `Window over; SAVERS_WINDOW_AFTER_USE_BY. ${GATE}` })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; paused by Saveful (ADMIN_SUSPENDED)' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'Not paused' })
  async resume(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.listings.resumeByCaller(await this.policy.resolve(req.user), id);
  }

  @Post(':id/withdraw-unsold')
  @HttpCode(200)
  @ApiOperation({ summary: 'Withdraw unsold food (R-LST-32): remaining → 0, reservations honoured' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'Already ended' })
  async withdraw(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.listings.withdrawUnsold(await this.policy.resolve(req.user), id);
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Copy into a new draft (SPEC §5.8); edit the times before publishing' })
  @ApiResponse({ status: 201, description: 'The new draft' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async duplicate(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.listings.duplicate(await this.policy.resolve(req.user), id);
  }
  // ─── B16 remaining food (S11) ───────────────────────────────────────────────

  @Get(':id/remaining')
  @ApiOperation({ summary: 'B16: what is left and what can be done with it (SPEC §10.1)' })
  @ApiResponse({
    status: 200,
    description:
      '{ remaining, eligibleForRelist (window ended and remaining + noShowUnits > 0), eligibleForDonate (food left and Connect on), noShowUnits (not yet moved on) }',
  })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  async remaining(@Req() req: SaversRequest, @Param('id') id: string) {
    return this.remainingFood.remaining(await this.policy.resolve(req.user), id);
  }

  @Post(':id/relist')
  @ApiOperation({ summary: `B16 List again on Savers (R-LST-22): new listing, published at once with a fresh declaration. ${NO_SHOW_NOTE}` })
  @ApiResponse({ status: 201, description: 'The new listing, as GET /savers/listings/:id (LIVE or SCHEDULED)' })
  @ApiResponse({ status: 400, description: `SAVERS_DECLARATION_REQUIRED, SAVERS_TERMS_REQUIRED, rule codes as create, window already over. ${GATE}` })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY, SAVERS_NOT_ACTIVATED, SAVERS_MODULE_OFF' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({
    status: 409,
    description:
      'SAVERS_REMAINING_NOT_ELIGIBLE (window not ended; draft or removed listing); SAVERS_INSUFFICIENT_STOCK { listingId, available }; SAVERS_MARKET_NOT_LIVE; SAVERS_PAYOUT_NOT_READY',
  })
  async relist(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversRelistListingDto) {
    return this.remainingFood.relist(await this.policy.resolve(req.user), id, dto);
  }

  @Post(':id/donate')
  @HttpCode(201)
  @ApiOperation({ summary: `B16 Donate now (R-CON-01): creates a Saveful Connect listing for charities. ${NO_SHOW_NOTE}` })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'uuid; a retry with the same key returns the same Connect listing' })
  @ApiResponse({ status: 201, description: '{ foodListingId } (the Connect listing id)' })
  @ApiResponse({
    status: 400,
    description:
      'Validation; Idempotency-Key missing; SAVERS_DECLARATION_REQUIRED; weightKg required (no known net weight); SAVERS_INVALID_WINDOW; SAVERS_WINDOW_AFTER_USE_BY; site has no location',
  })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; SAVERS_MODULE_OFF { module: "CONNECT" }' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'SAVERS_INSUFFICIENT_STOCK { listingId, available }; SAVERS_REMAINING_NOT_ELIGIBLE (draft or removed)' })
  async donate(
    @Req() req: SaversRequest,
    @Param('id') id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: SaversDonateListingDto,
  ) {
    if (!idempotencyKey || !UUID.test(idempotencyKey)) throw new BadRequestException('Idempotency-Key header (uuid) is required.');
    return this.remainingFood.donate(await this.policy.resolve(req.user), req.user, id, dto, idempotencyKey.toLowerCase());
  }

  @Post(':id/close')
  @HttpCode(200)
  @ApiOperation({ summary: `B16 No Longer Available: takes the food off, ends the listing, records the outcome. ${NO_SHOW_NOTE}` })
  @ApiResponse({ status: 200, description: 'The listing, as GET /savers/listings/:id' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: 'SAVERS_INSUFFICIENT_STOCK { listingId, available: 0 } (nothing left); SAVERS_REMAINING_NOT_ELIGIBLE (draft or removed)' })
  async close(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversCloseListingDto) {
    return this.remainingFood.close(await this.policy.resolve(req.user), id, dto);
  }
}

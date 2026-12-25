import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../modules-admin/modules-caller';
import { MarketplaceEnabledGuard } from '../marketplace-enabled.guard';
import { ProductAccessPolicy } from './product-access';
import {
  SaversCreateProductDto,
  SaversProductGetQueryDto,
  SaversProductListQueryDto,
  SaversProductPhotoDto,
  SaversUpdateProductDto,
} from './products.dto';
import { ProductsService } from './products.service';

/**
 * My Products, B04A/B04B/B04C (CONTRACT B.2). Products are shared foundation #3, so there is no Savers module switch
 * here. Savers needs no paid plan, so writes skip the subscription gate.
 */
@ApiTags('Savers products')
@ApiBearerAuth('bearer')
@Controller('savers/products')
@UseGuards(MarketplaceEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
export class SaversProductsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly products: ProductsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Saved products (B04A bags / B04B items): ORG products plus SITE products in reach' })
  @ApiResponse({ status: 200, description: '{ rows, pagination }' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: siteId outside your reach; or charity/driver caller' })
  async list(@Req() req: SaversRequest, @Query() query: SaversProductListQueryDto) {
    return this.products.list(await this.policy.resolve(req.user), query);
  }

  @Post('photos')
  @ApiOperation({ summary: 'Presigned S3 upload for a product photo; save the returned url as imageUrl' })
  @ApiResponse({ status: 201, description: '{ uploadUrl, url }' })
  @ApiResponse({ status: 400, description: 'Not an image type' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY' })
  async photo(@Req() req: SaversRequest, @Body() dto: SaversProductPhotoDto) {
    return this.products.presignPhoto(await this.policy.resolve(req.user), dto.contentType);
  }

  @Get(':id')
  @NoCache()
  @ApiOperation({ summary: 'Product details with the one-balance stock panel (B04C, R-PRD-03)' })
  @ApiResponse({ status: 404, description: 'Not found, archived or out of reach; SAVERS_FORBIDDEN_SITE for siteId' })
  async get(@Req() req: SaversRequest, @Param('id') id: string, @Query() query: SaversProductGetQueryDto) {
    return this.products.get(await this.policy.resolve(req.user), id, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a product (Save for future listings, R-PRD-01)' })
  @ApiResponse({ status: 201, description: 'The product, as GET /savers/products/:id' })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_INVALID_PRICE (saver ≥ reference)' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; ORG product by a non-head-office role (R-PERM-03)' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  @ApiResponse({ status: 409, description: 'SAVERS_MARKET_NOT_LIVE: allergens given but the site has no market' })
  async create(@Req() req: SaversRequest, @Body() dto: SaversCreateProductDto) {
    return this.products.create(await this.policy.resolve(req.user), dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit product details (B04C Save product). Kind, scope and site cannot change' })
  @ApiResponse({ status: 400, description: 'Validation; SAVERS_INVALID_PRICE' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; ORG product by a non-head-office role (R-PERM-03)' })
  @ApiResponse({ status: 404, description: 'Not found, archived or out of reach' })
  async update(@Req() req: SaversRequest, @Param('id') id: string, @Body() dto: SaversUpdateProductDto) {
    return this.products.update(await this.policy.resolve(req.user), id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Archive a product: hidden from lists and details from now on' })
  @ApiResponse({ status: 204, description: 'Archived' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; ORG product by a non-head-office role (R-PERM-03)' })
  @ApiResponse({ status: 404, description: 'Not found, already archived or out of reach' })
  async archive(@Req() req: SaversRequest, @Param('id') id: string): Promise<void> {
    await this.products.archive(await this.policy.resolve(req.user), id);
  }
}

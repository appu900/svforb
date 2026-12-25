import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { SaversRequest } from '../modules-admin/modules-caller';
import { MarketplaceEnabledGuard } from '../marketplace-enabled.guard';
import { ProductAccessPolicy } from './product-access';
import { SaversProductGetQueryDto } from './products.dto';
import { TaxonomyService } from './taxonomy.service';

/** Categories, food types, storage, allergens (per market), dietary tags and standard images (CONTRACT B.2). */
@ApiTags('Savers products')
@ApiBearerAuth('bearer')
@Controller('savers/taxonomy')
@UseGuards(MarketplaceEnabledGuard, JwtAuthGuard)
export class SaversTaxonomyController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly taxonomy: TaxonomyService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Product taxonomy; allergens follow the market of siteId (or of the organisation)' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE: siteId outside your reach' })
  @ApiResponse({ status: 409, description: 'SAVERS_MARKET_NOT_LIVE: no market for the site or organisation' })
  async get(@Req() req: SaversRequest, @Query() query: SaversProductGetQueryDto) {
    return this.taxonomy.taxonomy(await this.policy.resolve(req.user), query.siteId);
  }
}

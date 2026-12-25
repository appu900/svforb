import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreDocumentDto, SellMoreDocumentsService } from '../documents/documents.service';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { CreateLotDto, InventoryQueryDto, LotsQueryDto, UpdateLotDto } from './inventory.dto';
import { SellMoreLotsService } from './lots.service';

/** M02, M03 and private documents (CONTRACT B.2). */
@ApiTags('Sell More inventory')
@ApiBearerAuth('bearer')
@Controller('sell-more')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreInventoryController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly lots: SellMoreLotsService,
    private readonly documents: SellMoreDocumentsService,
  ) {}

  @Get('inventory')
  @ApiOperation({ summary: 'Products with their stock' })
  async inventory(@Req() req: SellMoreRequest, @Query() q: InventoryQueryDto) {
    return this.lots.inventory(await this.access.caller(req.user), q);
  }

  @Get('lots')
  @ApiOperation({ summary: 'Stock lots, newest first' })
  async list(@Req() req: SellMoreRequest, @Query() q: LotsQueryDto) {
    return this.lots.list(await this.access.caller(req.user), q);
  }

  @Post('lots')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Add a stock lot' })
  async create(@Req() req: SellMoreRequest, @Body() dto: CreateLotDto) {
    return this.lots.create(await this.access.caller(req.user), dto, req);
  }

  @Get('lots/:id')
  @ApiOperation({ summary: 'One stock lot' })
  async get(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.lots.get(await this.access.caller(req.user), id);
  }

  @Patch('lots/:id')
  @ApiOperation({ summary: 'Change a lot; once listed only quantity, location and documents' })
  async update(@Req() req: SellMoreRequest, @Param('id') id: string, @Body() dto: UpdateLotDto) {
    return this.lots.update(await this.access.caller(req.user), id, dto);
  }

  @Delete('lots/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a lot that was never listed' })
  async remove(@Req() req: SellMoreRequest, @Param('id') id: string): Promise<void> {
    await this.lots.remove(await this.access.caller(req.user), id);
  }

  @Post('documents')
  @ApiOperation({ summary: 'Start an upload: PUT the file to uploadUrl with the headers, then call complete' })
  async startDocument(@Req() req: SellMoreRequest, @Body() dto: SellMoreDocumentDto) {
    return this.documents.start(await this.access.caller(req.user), dto);
  }

  @Post('documents/:id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check the uploaded file; a wrong one is deleted' })
  async completeDocument(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.documents.complete(await this.access.caller(req.user), id);
  }

  @Get('documents/:id/link')
  @ApiOperation({ summary: 'A 15-minute link, after an access check' })
  async documentLink(@Req() req: SellMoreRequest, @Param('id') id: string) {
    return this.documents.link(await this.access.caller(req.user), id);
  }
}

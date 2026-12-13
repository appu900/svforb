import { Controller, Get, Header, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { CSV_CONTENT_TYPE } from '../insights/csv';
import { SaversRequest } from '../modules-admin/modules-caller';
import { ProductAccessPolicy } from '../products/product-access';
import { SaversEnabledGuard } from '../savers-enabled.guard';
import { SaversStatementIdParamDto, SaversStatementsDto, SaversStatementsQueryDto } from './statements.dto';
import { StatementService } from './statement.service';

const ERR_403 = 'Head office (ORG_ADMIN / SUPER_ADMIN) or the view-only Enterprise Admin only';

/** B.11 monthly statements (S13, R-PAY-07). Written by the hourly job; these routes only read. */
@ApiTags('Savers statements')
@ApiBearerAuth('bearer')
@Controller('savers/statements')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversStatementsController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly statements: StatementService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'B.11 monthly statements of the organisation, newest month first; paginated' })
  @ApiResponse({ status: 200, type: SaversStatementsDto })
  @ApiResponse({ status: 400, description: 'Validation (from/to not YYYY-MM)' })
  @ApiResponse({ status: 403, description: ERR_403 })
  async list(@Req() req: SaversRequest, @Query() q: SaversStatementsQueryDto) {
    return this.statements.list(await this.policy.resolve(req.user), q);
  }

  @Get(':id/export.csv')
  @ApiOperation({ summary: 'B.11 statement CSV (UTF-8 BOM): one row per order, then a TOTAL row equal to the statement totals' })
  @ApiProduces('text/csv')
  @ApiResponse({ status: 200, description: 'text/csv' })
  @ApiResponse({ status: 403, description: ERR_403 })
  @ApiResponse({ status: 404, description: 'Statement not found (or of another organisation)' })
  @Header('Cache-Control', 'no-store')
  async exportCsv(@Req() req: SaversRequest, @Param() p: SaversStatementIdParamDto, @Res() res: Response): Promise<void> {
    const { csv, filename } = await this.statements.exportCsv(await this.policy.resolve(req.user), p.id);
    res.status(200).setHeader('Content-Type', CSV_CONTENT_TYPE).setHeader('Content-Disposition', `attachment; filename="${filename}"`).send(csv);
  }
}

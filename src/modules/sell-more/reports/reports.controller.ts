import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../infra/http-cache/http-cache.decorators';
import { CSV_CONTENT_TYPE } from '../../savers/insights/csv';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import type { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreEnabledGuard } from '../sell-more-enabled.guard';
import { SellMoreHomeService } from './home.service';
import { ReportPageDto, ReportQueryDto } from './report-scope';
import { CsvFile, ReportSection, SellMoreReportsService } from './reports.service';

class HomeQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) siteId?: number;
}

/** Sent directly, so no JSON interceptor touches the file. */
export function sendCsv(res: Response, file: CsvFile): void {
  res
    .status(200)
    .setHeader('Content-Type', CSV_CONTENT_TYPE)
    .setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    .setHeader('Cache-Control', 'no-store')
    .setHeader('X-Content-Type-Options', 'nosniff')
    .send(file.body);
}

/** M01 (CONTRACT B.1). */
@ApiTags('Sell More reports')
@ApiBearerAuth('bearer')
@Controller('sell-more/home')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreHomeController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly homeService: SellMoreHomeService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'What needs attention, counts and this month' })
  async home(@Req() req: SellMoreRequest, @Query() q: HomeQueryDto) {
    return this.homeService.home(await this.access.caller(req.user), q.siteId);
  }
}

/** D08 (CONTRACT B.9). Head office, the view-only Enterprise Admin, and a site admin for their own sites. */
@ApiTags('Sell More reports')
@ApiBearerAuth('bearer')
@Controller('sell-more/reports')
@UseGuards(SellMoreEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SellMoreReportsController {
  constructor(
    private readonly access: SellMoreAccessService,
    private readonly reports: SellMoreReportsService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'D08 Overview' })
  async overview(@Req() req: SellMoreRequest, @Query() q: ReportQueryDto) {
    return this.reports.overview(await this.access.caller(req.user), q);
  }

  @Get('listings.csv')
  @ApiOperation({ summary: 'Listings as a CSV file' })
  listingsCsv(@Req() req: SellMoreRequest, @Query() q: ReportQueryDto, @Res() res: Response) {
    return this.csv(req, 'listings', q, res);
  }

  @Get('orders.csv')
  @ApiOperation({ summary: 'Orders as a CSV file' })
  ordersCsv(@Req() req: SellMoreRequest, @Query() q: ReportQueryDto, @Res() res: Response) {
    return this.csv(req, 'orders', q, res);
  }

  @Get('buyers.csv')
  @ApiOperation({ summary: 'Buyers as a CSV file' })
  buyersCsv(@Req() req: SellMoreRequest, @Query() q: ReportQueryDto, @Res() res: Response) {
    return this.csv(req, 'buyers', q, res);
  }

  @Get('food.csv')
  @ApiOperation({ summary: 'Food as a CSV file' })
  foodCsv(@Req() req: SellMoreRequest, @Query() q: ReportQueryDto, @Res() res: Response) {
    return this.csv(req, 'food', q, res);
  }

  @Get('listings')
  @ApiOperation({ summary: 'Listings on sale in the period' })
  listings(@Req() req: SellMoreRequest, @Query() q: ReportPageDto) {
    return this.section(req, 'listings', q);
  }

  @Get('orders')
  @ApiOperation({ summary: 'Orders of the period' })
  orders(@Req() req: SellMoreRequest, @Query() q: ReportPageDto) {
    return this.section(req, 'orders', q);
  }

  @Get('buyers')
  @ApiOperation({ summary: 'Buyers of the period, biggest first' })
  buyers(@Req() req: SellMoreRequest, @Query() q: ReportPageDto) {
    return this.section(req, 'buyers', q);
  }

  @Get('food')
  @ApiOperation({ summary: 'Where the food went' })
  food(@Req() req: SellMoreRequest, @Query() q: ReportPageDto) {
    return this.section(req, 'food', q);
  }

  private async section(req: SellMoreRequest, section: ReportSection, q: ReportPageDto) {
    return this.reports.section(await this.access.caller(req.user), section, q);
  }

  private async csv(req: SellMoreRequest, section: ReportSection, q: ReportQueryDto, res: Response): Promise<void> {
    sendCsv(res, await this.reports.csv(await this.access.caller(req.user), section, q));
  }
}

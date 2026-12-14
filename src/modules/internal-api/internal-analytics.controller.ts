import { Controller, Get, Header, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { NoCache } from '../../infra/http-cache/http-cache.decorators';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import {
  SaversAnalyticsBusinessesDto,
  SaversAnalyticsExportQueryDto,
  SaversAnalyticsKpisDto,
  SaversAnalyticsMarketRowDto,
  SaversAnalyticsOutcomesDto,
  SaversAnalyticsPurchasersDto,
  SaversAnalyticsQueryDto,
  SaversAnalyticsSeriesRowDto,
} from '../savers/insights/analytics.dto';
import { SaversAnalyticsService } from '../savers/insights/analytics.service';
import { CSV_CONTENT_TYPE, csvFilename } from '../savers/insights/csv';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { InternalClient } from './internal-client.decorator';
import { InternalHmacGuard } from './hmac.guard';

const AUTH = '401 INTERNAL_AUTH_INVALID: missing/bad signature, stale timestamp, replayed nonce, or a key that is not INDIA_WEB';

/**
 * CONTRACT §D, S13 task 6: Savers analytics for saveful-india-web (D04), HMAC client INDIA_WEB only. Read-only.
 * Money is per currency, counts are global; the only consumer field is `consumerRef` (purchasers).
 */
@ApiTags('Savers internal analytics (india-web)')
@ApiSecurity('internal-hmac')
@Controller('internal/analytics/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('INDIA_WEB')
@SkipSubscriptionCheck()
@NoCache()
export class InternalAnalyticsController {
  constructor(private readonly analytics: SaversAnalyticsService) {}

  @Get('kpis')
  @ApiOperation({ summary: 'D04 KPI row: per-currency sales, change vs previous period, Saveful net revenue, donated; global counts' })
  @ApiResponse({ status: 200, type: SaversAnalyticsKpisDto })
  @ApiResponse({ status: 400, description: 'Validation; unknown market' })
  @ApiResponse({ status: 401, description: AUTH })
  kpis(@Query() q: SaversAnalyticsQueryDto) {
    return this.analytics.kpis(q);
  }

  @Get('sales-series')
  @ApiOperation({ summary: 'Sales and sold orders per day/week/month bucket and currency (every bucket, zeros included)' })
  @ApiResponse({ status: 200, type: [SaversAnalyticsSeriesRowDto] })
  @ApiResponse({ status: 401, description: AUTH })
  salesSeries(@Query() q: SaversAnalyticsQueryDto) {
    return this.analytics.salesSeries(q);
  }

  @Get('order-outcomes')
  @ApiOperation({ summary: 'Orders by final outcome in the period (counts) and gift / nominee share' })
  @ApiResponse({ status: 200, type: SaversAnalyticsOutcomesDto })
  @ApiResponse({ status: 401, description: AUTH })
  orderOutcomes(@Query() q: SaversAnalyticsQueryDto) {
    return this.analytics.orderOutcomes(q);
  }

  @Get('by-market')
  @ApiOperation({ summary: 'One row per market, in its currency and timezone' })
  @ApiResponse({ status: 200, type: [SaversAnalyticsMarketRowDto] })
  @ApiResponse({ status: 401, description: AUTH })
  byMarket(@Query() q: SaversAnalyticsQueryDto) {
    return this.analytics.byMarket(q);
  }

  @Get('businesses')
  @ApiOperation({ summary: 'Business funnel and retention (brief §25)' })
  @ApiResponse({ status: 200, type: SaversAnalyticsBusinessesDto })
  @ApiResponse({ status: 401, description: AUTH })
  businesses(@Query() q: SaversAnalyticsQueryDto) {
    return this.analytics.businesses(q);
  }

  @Get('purchasers')
  @ApiOperation({ summary: 'Purchasers with a sold order in the period (consumerRef only), by consumerRef; paginated (≤ 500)' })
  @ApiResponse({ status: 200, type: SaversAnalyticsPurchasersDto })
  @ApiResponse({ status: 401, description: AUTH })
  purchasers(@Query() q: SaversAnalyticsQueryDto) {
    return this.analytics.purchasers(q);
  }

  @Get('export.csv')
  @ApiOperation({ summary: 'CSV of one section (UTF-8 BOM, filter comment line); the same numbers as the JSON' })
  @ApiProduces('text/csv')
  @ApiResponse({ status: 200, description: 'text/csv' })
  @ApiResponse({ status: 401, description: AUTH })
  @Header('Cache-Control', 'no-store')
  async exportCsv(@Query() q: SaversAnalyticsExportQueryDto, @Res() res: Response): Promise<void> {
    const { csv, period } = await this.analytics.exportCsv(q.section, q);
    res
      .status(200)
      .setHeader('Content-Type', CSV_CONTENT_TYPE)
      .setHeader('Content-Disposition', `attachment; filename="${csvFilename(`analytics-${q.section}`, period.from, period.to)}"`)
      .send(csv);
  }
}

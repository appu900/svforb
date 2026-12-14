import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Consumer } from '@prisma/client';
import { SkipSubscriptionCheck } from '../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversIssueCreateDto, SaversIssuePresignDto, SaversIssuePresignResultDto, SaversIssueView } from '../savers/issues/issues.dto';
import { IssuesService } from '../savers/issues/issues.service';
import { internalAuthInvalid } from '../savers/savers.errors';
import { SaversEnabledGuard } from '../savers/savers-enabled.guard';
import { InternalHmacGuard, InternalRequest } from './hmac.guard';
import { InternalClient } from './internal-client.decorator';
import { ApiHmacHeaders } from './internal-savers.controller';

function consumerOf(req: InternalRequest): Consumer {
  if (!req.consumer) throw internalAuthInvalid();
  return req.consumer;
}

/** sv1 → svforb C12.2 Report an issue (CONTRACT §C, S11c). X-Saveful-Consumer is required. */
@ApiTags('Savers internal (sv1)')
@ApiSecurity('internal-hmac')
@ApiHmacHeaders()
@ApiResponse({ status: 401, description: 'INTERNAL_AUTH_INVALID (also when X-Saveful-Consumer is missing)' })
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, InternalHmacGuard)
@InternalClient('SV1')
@SkipSubscriptionCheck()
export class InternalIssuesController {
  constructor(private readonly issues: IssuesService) {}

  @Post('uploads/presign')
  @HttpCode(200)
  @ApiOperation({ summary: 'Presigned S3 PUT for one issue photo (5 minutes); private to the consumer' })
  @ApiResponse({ status: 200, type: SaversIssuePresignResultDto })
  @ApiResponse({ status: 400, description: 'Not JPEG, PNG, WebP or HEIC' })
  presign(@Req() req: InternalRequest, @Body() dto: SaversIssuePresignDto) {
    return this.issues.presignPhoto(consumerOf(req), dto.contentType);
  }

  @Post('orders/:publicId/issues')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'C12.2 report a problem (R-ORD-33): purchaser only, from payment until collectionEnd + issueReportWindowHours. ' +
      'One unresolved issue per order: a repeat returns it',
  })
  @ApiResponse({ status: 200, type: SaversIssueView })
  @ApiResponse({ status: 400, description: 'Validation (details ≤ 1000, ≤ 3 photos); a photo upload that is not this consumer’s' })
  @ApiResponse({ status: 404, description: 'Unknown or unpaid order, or the caller did not buy it' })
  @ApiResponse({ status: 409, description: 'SAVERS_ISSUE_WINDOW_CLOSED (details.closedAt)' })
  create(@Req() req: InternalRequest, @Param('publicId') publicId: string, @Body() dto: SaversIssueCreateDto) {
    return this.issues.create(consumerOf(req), publicId, dto);
  }
}

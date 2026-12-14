import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ProductImportStatus } from '@prisma/client';
import { JwtAuthGuard } from '../../../../common/guards/jwt-auth.guard';
import { NoCache } from '../../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../../subscriptions/decorators/skip-subscription-check.decorator';
import { SaversRequest } from '../../modules-admin/modules-caller';
import { SaversEnabledGuard } from '../../savers-enabled.guard';
import { ProductAccessPolicy } from '../product-access';
import { MAX_IMPORT_BYTES } from './product-import.csv';
import { ProductImportService, SaversProductImportStatus } from './product-import.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[1-9]\d{0,9}$/;

export class SaversProductImportJobDto {
  @ApiProperty() jobId!: string;
}

class SaversProductImportErrorDto {
  @ApiProperty({ description: 'Line of the file (header = 1); 0 = the whole file' }) row!: number;
  @ApiProperty({ nullable: true, type: String, description: 'CSV column, or null when the row as a whole failed' }) field!: string | null;
  @ApiProperty({ description: 'REQUIRED, INVALID, or a CONTRACT §I code such as SAVERS_INVALID_PRICE' }) code!: string;
}

export class SaversProductImportStatusDto {
  @ApiProperty() jobId!: string;
  @ApiProperty({ enum: ProductImportStatus }) status!: ProductImportStatus;
  @ApiProperty() rowsTotal!: number;
  @ApiProperty() rowsOk!: number;
  @ApiProperty() rowsFailed!: number;
  @ApiProperty({ type: [SaversProductImportErrorDto], description: 'Up to 2,000, in row order' }) errors!: SaversProductImportErrorDto[];
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) finishedAt!: string | null;
}

/** PB1 task 6 (CONTRACT B.2): product CSV import for the portal. */
@ApiTags('Savers products')
@ApiBearerAuth('bearer')
@Controller('savers/products/import')
@UseGuards(SaversEnabledGuard, JwtAuthGuard)
@SkipSubscriptionCheck()
@NoCache()
export class SaversProductImportController {
  constructor(
    private readonly policy: ProductAccessPolicy,
    private readonly imports: ProductImportService,
  ) {}

  @Post()
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 5 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description:
            'UTF-8 CSV ≤ 2 MB, ≤ 2,000 rows. Columns: kind,name,description,category,foodType,referencePrice,saverPrice,netWeightKg,storage,allergens,dietary,sku,gtin,scope (allergens/dietary `;`-separated; prices in currency units, e.g. 12.50)',
        },
        siteId: { type: 'integer', description: 'Required when any row has scope SITE (or an empty scope)' },
      },
    },
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'uuid; uploading again with the same key and file returns the same jobId (other file → 409)' })
  @ApiOperation({ summary: 'Import products from CSV; returns a job to poll (rows are validated like POST /savers/products)' })
  @ApiResponse({ status: 202, type: SaversProductImportJobDto })
  @ApiResponse({ status: 400, description: 'No file; not UTF-8; wrong columns; no rows; > 2,000 rows; siteId missing for SITE rows; bad Idempotency-Key' })
  @ApiResponse({ status: 403, description: 'SAVERS_VIEW_ONLY; staff; ORG rows by someone who is not head office' })
  @ApiResponse({ status: 404, description: 'SAVERS_FORBIDDEN_SITE' })
  @ApiResponse({ status: 409, description: 'SAVERS_IDEMPOTENCY_CONFLICT' })
  @ApiResponse({ status: 413, description: 'File larger than 2 MB' })
  async upload(
    @Req() req: SaversRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('siteId') siteId: string | undefined,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<SaversProductImportJobDto> {
    if (key !== undefined && !UUID.test(key)) throw new BadRequestException('Idempotency-Key must be a uuid.');
    if (siteId !== undefined && siteId !== '' && !ID.test(siteId)) throw new BadRequestException('siteId must be a site id.');
    const site = siteId ? Number(siteId) : null;
    return this.imports.upload(await this.policy.resolve(req.user), file, site, key ?? null);
  }

  @Get(':jobId')
  @ApiOperation({ summary: 'Import job progress and row errors' })
  @ApiResponse({ status: 200, type: SaversProductImportStatusDto })
  @ApiResponse({ status: 403, description: 'Staff' })
  @ApiResponse({ status: 404, description: "Unknown job, or another organisation's / site's job" })
  async status(@Req() req: SaversRequest, @Param('jobId') jobId: string): Promise<SaversProductImportStatus> {
    return this.imports.status(await this.policy.resolve(req.user), jobId);
  }
}

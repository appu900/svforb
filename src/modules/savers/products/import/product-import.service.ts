import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ProductImportStatus, ProductScope } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { SiteAdminScope } from '../../issues/site-admin-scope';
import { ListingsQueue } from '../../listings/listings.queue';
import { reasonOf } from '../../recurring/recurring-generator.service';
import { SaversClock } from '../../savers-clock';
import { idempotencyConflict, SAVERS_ERROR, viewOnly } from '../../savers.errors';
import { ProductAccessPolicy, ProductCaller } from '../product-access';
import { SaversCreateProductDto } from '../products.dto';
import { ProductsService } from '../products.service';
import {
  CsvRecord,
  FIELD_TO_COLUMN,
  headerIndex,
  ImportColumn,
  ImportRowError,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  readCsv,
  rowToProduct,
} from './product-import.csv';

/** A RUNNING job not touched for this long is taken over (the worker died mid-file). */
export const IMPORT_STALE_MS = 10 * 60 * 1000;
/** A QUEUED job not started after this long is started by the sweep (the enqueue was lost). */
export const IMPORT_QUEUED_GRACE_MS = 2 * 60 * 1000;
/** Errors kept per job (the rest are counted in rowsFailed). */
const MAX_STORED_ERRORS = 2_000;

export interface SaversProductImportStatus {
  jobId: string;
  status: ProductImportStatus;
  rowsTotal: number;
  rowsOk: number;
  rowsFailed: number;
  errors: ImportRowError[];
  createdAt: string;
  finishedAt: string | null;
}

interface Parsed {
  index: Map<ImportColumn, number>;
  rows: CsvRecord[];
}

function parse(csv: string): Parsed {
  const records = readCsv(csv);
  const [header, ...rows] = records;
  if (!header) throw new BadRequestException('The file is empty.');
  const index = headerIndex(header.cells);
  if (typeof index === 'string') throw new BadRequestException(`${index}. Columns: kind,name,description,category,foodType,referencePrice,saverPrice,netWeightKg,storage,allergens,dietary,sku,gtin,scope`);
  if (!rows.length) throw new BadRequestException('The file has no product rows.');
  if (rows.length > MAX_IMPORT_ROWS) throw new BadRequestException(`At most ${MAX_IMPORT_ROWS} rows per file (this file has ${rows.length}).`);
  return { index, rows };
}

function validationErrors(errors: ValidationError[]): { field: string; code: string }[] {
  return errors.map((e) => ({
    field: FIELD_TO_COLUMN[e.property] ?? e.property,
    code: e.value === undefined || e.value === '' || (e.constraints && 'isNotEmpty' in e.constraints) ? 'REQUIRED' : 'INVALID',
  }));
}

/** Which column a ProductsService rule failure is about. */
function fieldOf(err: unknown): string | null {
  const code = reasonOf(err);
  if (code === SAVERS_ERROR.INVALID_PRICE) return 'saverPrice';
  if (code === SAVERS_ERROR.VIEW_ONLY || code === SAVERS_ERROR.FORBIDDEN_SITE) return 'scope';
  const message = err instanceof HttpException ? String((err.getResponse() as { message?: unknown }).message ?? '') : '';
  if (/allergen/i.test(message)) return 'allergens';
  if (/mixed/i.test(message)) return 'foodType';
  if (/head office|shared library|siteId/i.test(message)) return 'scope';
  return null;
}

/**
 * Product CSV import (PB1 task 6, CONTRACT B.2). The upload is checked up front (size, columns, ≤ 2,000 rows, who may
 * create which scope) and stored in ProductImportJob with its Idempotency-Key; the BullMQ job then validates every row
 * with the same DTO and ProductsService rules as POST /savers/products and creates each product on its own. A failed
 * row is recorded as `{row, field, code}` and never stops the job. Progress (`rowsDone`) is saved after every row, so
 * a restarted job continues where it stopped; the 5-minute listings sweep restarts lost or stalled jobs.
 */
@Injectable()
export class ProductImportService {
  private readonly logger = new Logger(ProductImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly siteAdmins: SiteAdminScope,
    private readonly products: ProductsService,
    private readonly queue: ListingsQueue,
    private readonly clock: SaversClock,
  ) {}

  async upload(caller: ProductCaller, file: { buffer: Buffer; size: number } | undefined, siteId: number | null, key: string | null): Promise<{ jobId: string }> {
    if (caller.viewOnly) throw viewOnly();
    await this.siteAdmins.requireSites(caller, 'import products');
    if (!file || !file.size) throw new BadRequestException('Attach the CSV as the `file` field.');
    if (file.size > MAX_IMPORT_BYTES) throw new BadRequestException('The file can be at most 2 MB.');
    const csv = file.buffer.toString('utf8');
    if (csv.includes('\u0000') || csv.includes('�')) throw new BadRequestException('The file must be a UTF-8 CSV.');

    const { index, rows } = parse(csv);
    const scopes = new Set(rows.map((r) => rowToProduct(r.cells, index, siteId).body.scope));
    if (scopes.has(ProductScope.SITE)) {
      if (siteId === null) throw new BadRequestException('siteId is required to import SITE products.');
      await this.access.assertCanWriteSite(caller, siteId);
    }
    if (scopes.has(ProductScope.ORG)) this.access.assertCanWriteOrg(caller);

    const idempotencyKey = key ?? randomUUID();
    const hash = createHash('sha256').update(`${siteId ?? ''}\n${csv}`).digest('hex');
    const existing = await this.prisma.productImportJob.findUnique({
      where: { organisationId_idempotencyKey: { organisationId: caller.organisationId, idempotencyKey } },
      select: { publicId: true, requestHash: true },
    });
    if (existing) {
      if (existing.requestHash !== hash) throw idempotencyConflict();
      return { jobId: existing.publicId };
    }
    let job: { id: number; publicId: string };
    try {
      job = await this.prisma.productImportJob.create({
        data: {
          organisationId: caller.organisationId,
          userId: caller.userId,
          siteId,
          idempotencyKey,
          requestHash: hash,
          rowsTotal: rows.length,
          csv,
        },
        select: { id: true, publicId: true },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        // The same key uploaded twice at once: both answers name the one job.
        const again = await this.prisma.productImportJob.findUniqueOrThrow({
          where: { organisationId_idempotencyKey: { organisationId: caller.organisationId, idempotencyKey } },
          select: { publicId: true, requestHash: true },
        });
        if (again.requestHash !== hash) throw idempotencyConflict();
        return { jobId: again.publicId };
      }
      throw err;
    }
    await this.queue.enqueueImport(job.id);
    return { jobId: job.publicId };
  }

  async status(caller: ProductCaller, publicId: string): Promise<SaversProductImportStatus> {
    await this.siteAdmins.requireSites(caller, 'see product imports');
    const job = await this.prisma.productImportJob.findUnique({ where: { publicId } });
    // Another organisation's job, or (for a site admin) another site's: 404, never a hint that it exists.
    if (!job || job.organisationId !== caller.organisationId) throw new NotFoundException();
    if (job.siteId !== null && caller.reach !== null && !caller.reach.includes(job.siteId)) throw new NotFoundException();
    if (job.siteId === null && !caller.isHeadOffice && job.userId !== caller.userId) throw new NotFoundException();
    return {
      jobId: job.publicId,
      status: job.status,
      rowsTotal: job.rowsTotal,
      rowsOk: job.rowsOk,
      rowsFailed: job.rowsFailed,
      errors: job.errors as unknown as ImportRowError[],
      createdAt: job.createdAt.toISOString(),
      finishedAt: job.finishedAt?.toISOString() ?? null,
    };
  }

  /** The BullMQ job. Safe to run twice: only the run that claims the job works on it. Never throws. */
  async process(jobId: number): Promise<void> {
    try {
      await this.run(jobId);
    } catch (err) {
      this.logger.error(`Product import ${jobId} stopped: ${(err as Error).message}`);
    }
  }

  /** Restarts imports whose enqueue was lost or whose worker died. Never throws. */
  async sweep(): Promise<void> {
    try {
      const now = this.clock.now().getTime();
      const due = await this.prisma.productImportJob.findMany({
        where: {
          OR: [
            { status: ProductImportStatus.QUEUED, createdAt: { lt: new Date(now - IMPORT_QUEUED_GRACE_MS) } },
            { status: ProductImportStatus.RUNNING, updatedAt: { lt: new Date(now - IMPORT_STALE_MS) } },
          ],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 20,
      });
      for (const j of due) await this.process(j.id);
    } catch (err) {
      this.logger.error(`Product import sweep failed: ${(err as Error).message}`);
    }
  }

  private async claim(jobId: number): Promise<boolean> {
    const now = this.clock.now();
    const stale = new Date(now.getTime() - IMPORT_STALE_MS);
    const claimed = await this.prisma.productImportJob.updateMany({
      where: {
        id: jobId,
        OR: [{ status: ProductImportStatus.QUEUED }, { status: ProductImportStatus.RUNNING, updatedAt: { lt: stale } }],
      },
      data: { status: ProductImportStatus.RUNNING, startedAt: now },
    });
    return claimed.count === 1;
  }

  private async run(jobId: number): Promise<void> {
    if (!(await this.claim(jobId))) return;
    const job = await this.prisma.productImportJob.findUniqueOrThrow({ where: { id: jobId } });
    const fail = async (code: string) => {
      await this.prisma.productImportJob.update({
        where: { id: jobId },
        data: { status: ProductImportStatus.FAILED, errors: [{ row: 0, field: null, code }], csv: null, finishedAt: this.clock.now() },
      });
    };
    if (job.csv === null) return fail('FILE_MISSING');
    let parsed: Parsed;
    try {
      parsed = parse(job.csv);
    } catch {
      return fail('INVALID_FILE');
    }
    // Permissions were checked at upload for every scope in the file; the job acts for the uploader.
    const caller: ProductCaller = {
      userId: job.userId,
      organisationId: job.organisationId,
      reach: job.siteId !== null ? [job.siteId] : [],
      role: null,
      isHeadOffice: true,
      viewOnly: false,
      tokenSiteId: job.siteId,
    };
    const errors = (job.errors as unknown as ImportRowError[]) ?? [];
    let { rowsOk, rowsFailed } = job;
    for (let i = job.rowsDone; i < parsed.rows.length; i++) {
      const record = parsed.rows[i];
      const rowErrors = await this.importRow(caller, record, parsed.index, job.siteId);
      if (rowErrors.length) {
        rowsFailed++;
        for (const e of rowErrors) if (errors.length < MAX_STORED_ERRORS) errors.push(e);
      } else rowsOk++;
      await this.prisma.productImportJob.update({
        where: { id: jobId },
        data: { rowsDone: i + 1, rowsOk, rowsFailed, errors: errors as unknown as Prisma.InputJsonValue },
      });
    }
    await this.prisma.productImportJob.update({
      where: { id: jobId },
      data: { status: ProductImportStatus.COMPLETED, csv: null, finishedAt: this.clock.now() },
    });
  }

  private async importRow(caller: ProductCaller, record: CsvRecord, index: Map<ImportColumn, number>, siteId: number | null): Promise<ImportRowError[]> {
    const { body, errors } = rowToProduct(record.cells, index, siteId);
    const dto = plainToInstance(SaversCreateProductDto, body);
    const invalid = validationErrors(await validate(dto, { whitelist: true, forbidNonWhitelisted: true }));
    const all = [...errors, ...invalid.filter((v) => !errors.some((e) => e.field === v.field))];
    if (all.length) return all.map((e) => ({ row: record.row, ...e }));
    try {
      await this.products.create(caller, dto);
      return [];
    } catch (err) {
      if (!(err instanceof HttpException)) this.logger.warn(`Product import row ${record.row} failed: ${(err as Error).message}`);
      return [{ row: record.row, field: fieldOf(err), code: reasonOf(err) }];
    }
  }
}

import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma, SaversBulkRequestStatus, SaversListingStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SAVERS_TERMS_VERSION } from '../activation/activation.constants';
import { ActivationService } from '../activation/activation.service';
import { ProductAccessPolicy, ProductCaller } from '../products/product-access';
import { reasonOf } from '../recurring/recurring-generator.service';
import { requestHash } from '../recurring/recurring-rules.service';
import { SaversClock } from '../savers-clock';
import { declarationRequired, idempotencyConflict, termsRequired } from '../savers.errors';
import { SiteSettingsService } from '../site-settings/site-settings.service';
import { SaversBulkListingDto } from './bulk-listings.dto';
import { SaversCreateListingDto } from './listings.dto';
import { ListingsService, SaversListingDetail } from './listings.service';

/** A request still RUNNING after this long is taken to have crashed; a retry with its key resumes it. */
const STALE_RUNNING_MS = 10 * 60 * 1000;

type RowResult = { listingId: string } | { code: string; message: string };

export interface SaversBulkListingResult {
  /** Listings published, in request order (listing response) */
  created: SaversListingDetail[];
  /** Rows not listed: `index` into `items`, `code` (CONTRACT §I, or NOT_FOUND / INVALID), `message` */
  errors: { index: number; code: string; message: string }[];
}

/**
 * Bulk listing (S14b, CONTRACT B.3 bulk). Each row is all-or-nothing through the normal create + publish path (same
 * validation, declaration, stock allocation and events as one listing); a row that fails leaves nothing behind. The
 * whole request needs an Idempotency-Key: each row's outcome is stored as it goes, so a retry returns the same result or,
 * after a crash, continues with the rows not yet done, and never lists a row twice.
 */
@Injectable()
export class BulkListingsService {
  private readonly logger = new Logger(BulkListingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly activation: ActivationService,
    private readonly listings: ListingsService,
    private readonly siteSettings: SiteSettingsService,
    private readonly clock: SaversClock,
  ) {}

  async bulk(caller: ProductCaller, dto: SaversBulkListingDto, idempotencyKey: string): Promise<SaversBulkListingResult> {
    await this.access.assertCanWriteSite(caller, dto.siteId);
    if (dto.declarationAccepted !== true) throw declarationRequired();
    if (dto.termsVersion !== SAVERS_TERMS_VERSION) throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    const hash = requestHash(dto);

    const request = await this.claim(caller, dto.siteId, idempotencyKey, hash);
    if (request.status === SaversBulkRequestStatus.COMPLETED) return this.render(dto, request.result as Record<string, RowResult>);

    const results: Record<string, RowResult> = { ...(request.result as Record<string, RowResult>) };
    try {
      // R-LST-10 once for the batch: a site that cannot sell refuses the whole request (nothing is created).
      await this.activation.assertCanList(caller.organisationId, dto.siteId);
    } catch (err) {
      if (!Object.keys(results).length) await this.prisma.saversBulkListingRequest.delete({ where: { id: request.id } });
      throw err;
    }
    const defaults = await this.siteSettings.view(dto.siteId);
    const products = await this.prisma.product.findMany({
      where: { publicId: { in: [...new Set(dto.items.map((i) => i.productId))] }, organisationId: caller.organisationId, archivedAt: null },
      select: { publicId: true, kind: true },
    });
    const kindOf = new Map(products.map((p) => [p.publicId, p.kind]));

    for (const [index, item] of dto.items.entries()) {
      if (results[index]) continue; // done before a crash
      const kind = kindOf.get(item.productId);
      let outcome: RowResult;
      if (!kind) {
        outcome = { code: 'NOT_FOUND', message: 'Product not found.' };
      } else {
        const create: SaversCreateListingDto = Object.assign(new SaversCreateListingDto(), {
          siteId: dto.siteId,
          productId: item.productId,
          kind,
          referencePriceMinor: item.referencePriceMinor,
          saverPriceMinor: item.saverPriceMinor,
          quantityTotal: item.quantityTotal,
          collectionStart: dto.collectionStart,
          collectionEnd: dto.collectionEnd,
          foodDateType: item.foodDateType,
          foodDate: item.foodDate ?? null,
          instructions: defaults.collectionInstructions,
        });
        outcome = await this.row(caller, create, dto);
      }
      results[index] = outcome;
      await this.prisma.saversBulkListingRequest.update({ where: { id: request.id }, data: { result: results as Prisma.InputJsonValue } });
    }
    await this.prisma.saversBulkListingRequest.update({
      where: { id: request.id },
      data: { status: SaversBulkRequestStatus.COMPLETED, result: results as Prisma.InputJsonValue },
    });
    return this.render(dto, results);
  }

  /** One row: create the draft, publish it; if publishing fails the draft (never public) is deleted. */
  private async row(caller: ProductCaller, create: SaversCreateListingDto, dto: SaversBulkListingDto): Promise<RowResult> {
    let draftId: number | null = null;
    try {
      const draft = await this.listings.createRow(caller, create);
      draftId = draft.id;
      const published = await this.listings.publish(caller, draft.publicId, { declarationAccepted: dto.declarationAccepted, termsVersion: dto.termsVersion });
      return { listingId: published.id };
    } catch (err) {
      if (draftId !== null) {
        await this.prisma.saversListing.deleteMany({ where: { id: draftId, status: SaversListingStatus.DRAFT } }).catch((e: Error) => {
          this.logger.error(`Bulk listing: draft ${draftId} of a failed row not removed: ${e.message}`);
        });
      }
      return { code: reasonOf(err), message: (err as Error).message };
    }
  }

  /** The request row for this key: new (RUNNING), finished (returned as is), or a crashed one to resume. */
  private async claim(caller: ProductCaller, siteId: number, key: string, hash: string) {
    const where = { organisationId_idempotencyKey: { organisationId: caller.organisationId, idempotencyKey: key } };
    for (let attempt = 0; attempt < 2; attempt++) {
      const existing = await this.prisma.saversBulkListingRequest.findUnique({ where });
      if (existing) {
        if (existing.requestHash !== hash) throw idempotencyConflict();
        if (existing.status === SaversBulkRequestStatus.COMPLETED) return existing;
        const stale = this.clock.now().getTime() - existing.updatedAt.getTime() > STALE_RUNNING_MS;
        if (!stale) throw new ConflictException('This bulk listing is still being processed. Retry with the same Idempotency-Key in a moment.');
        // Take over a crashed run (only one caller wins the conditional update).
        const taken = await this.prisma.saversBulkListingRequest.updateMany({
          where: { id: existing.id, status: SaversBulkRequestStatus.RUNNING, updatedAt: existing.updatedAt },
          data: { userId: caller.userId },
        });
        if (taken.count === 1) return existing;
        throw new ConflictException('This bulk listing is still being processed. Retry with the same Idempotency-Key in a moment.');
      }
      try {
        return await this.prisma.saversBulkListingRequest.create({
          data: { organisationId: caller.organisationId, siteId, userId: caller.userId, idempotencyKey: key, requestHash: hash },
        });
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
    throw new ConflictException('This bulk listing is still being processed. Retry with the same Idempotency-Key in a moment.');
  }

  private async render(dto: SaversBulkListingDto, results: Record<string, RowResult>): Promise<SaversBulkListingResult> {
    const created: SaversListingDetail[] = [];
    const errors: SaversBulkListingResult['errors'] = [];
    const ids = dto.items.map((_, i) => results[i]).filter((r): r is { listingId: string } => !!r && 'listingId' in r).map((r) => r.listingId);
    const rows = await this.prisma.saversListing.findMany({ where: { publicId: { in: ids } } });
    const byId = new Map(rows.map((r) => [r.publicId, r]));
    for (const [index] of dto.items.entries()) {
      const r = results[index];
      if (!r) continue;
      if ('listingId' in r) {
        const row = byId.get(r.listingId);
        if (row) created.push(await this.listings.detail(row));
      } else errors.push({ index, code: r.code, message: r.message });
    }
    return { created, errors };
  }
}

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma, SellMoreDocument, SellMoreDocumentKind, SellMoreDocumentPurpose, SellMoreDocumentStatus, SellMoreOrderStatus } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { S3Service } from '../../../uploads/s3/s3.service';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { Tx } from '../common/sell-more-tx';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { sellMoreError } from '../sell-more.errors';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_LOT_DOCUMENTS = 10;
const LINK_SECONDS = 15 * 60;
const UNUSED_AFTER_MS = 24 * 60 * 60 * 1000;

const TYPES: Record<string, { ext: string; start: number[] }> = {
  'application/pdf': { ext: 'pdf', start: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  'image/jpeg': { ext: 'jpg', start: [0xff, 0xd8, 0xff] },
  'image/png': { ext: 'png', start: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
};

/** Fixed names: a file's own name could give a hidden seller away. */
export const DOCUMENT_LABEL: Record<SellMoreDocumentKind, string> = {
  SPEC_SHEET: 'Spec sheet',
  FOOD_SAFETY: 'Food safety certificate',
  LAB_TEST: 'Lab test',
  PHOTO: 'Photo',
  INVOICE: 'Invoice',
  OTHER: 'Document',
};

/** Orders whose buyer may open the seller's lot documents (R-SM-MKT-04/05). */
const REVEALED: SellMoreOrderStatus[] = [SellMoreOrderStatus.CONFIRMED, SellMoreOrderStatus.INVOICED, SellMoreOrderStatus.DISPATCHED, SellMoreOrderStatus.DELIVERED, SellMoreOrderStatus.COMPLETED, SellMoreOrderStatus.REJECTED];

export class SellMoreDocumentDto {
  @ApiProperty({ enum: SellMoreDocumentPurpose }) @IsEnum(SellMoreDocumentPurpose) purpose!: SellMoreDocumentPurpose;
  @ApiPropertyOptional({ enum: SellMoreDocumentKind, description: 'What it is; for lot documents' }) @IsOptional() @IsEnum(SellMoreDocumentKind) kind?: SellMoreDocumentKind;
  @ApiProperty({ example: 'application/pdf' }) @IsString() @MaxLength(100) contentType!: string;
  @ApiProperty({ maximum: MAX_FILE_BYTES }) @IsInt() @Min(1) sizeBytes!: number;
}

export interface DocView {
  id: string;
  kind: SellMoreDocumentKind;
  label: string;
  available: boolean;
}

export function docView(d: Pick<SellMoreDocument, 'publicId' | 'kind'>, available = true): DocView {
  return { id: d.publicId, kind: d.kind, label: DOCUMENT_LABEL[d.kind], available };
}

/** Private files: spec sheets, invoices, delivery photos (R-SM-INV-09). */
@Injectable()
export class SellMoreDocumentsService implements OnModuleInit {
  private readonly logger = new Logger(SellMoreDocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly access: SellMoreAccessService,
    private readonly clock: SaversClock,
    private readonly jobs: SellMoreJobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'documents.unused', everyMs: 60 * MINUTE_MS, run: () => this.sweepUnused() });
  }

  async start(caller: SellMoreCaller, dto: SellMoreDocumentDto) {
    this.access.requirePerson(caller, dto.purpose === SellMoreDocumentPurpose.DELIVERY_PHOTO ? 'BUYER' : 'SELLER');
    const contentType = dto.contentType.trim().toLowerCase().replace('image/jpg', 'image/jpeg');
    const type = TYPES[contentType];
    const photo = contentType.startsWith('image/');
    if (!type || dto.sizeBytes > MAX_FILE_BYTES || (dto.purpose === SellMoreDocumentPurpose.DELIVERY_PHOTO && !photo)) throw sellMoreError('FILE_NOT_ALLOWED');
    const kind =
      dto.purpose === SellMoreDocumentPurpose.INVOICE
        ? SellMoreDocumentKind.INVOICE
        : dto.purpose === SellMoreDocumentPurpose.DELIVERY_PHOTO
          ? SellMoreDocumentKind.PHOTO
          : dto.kind && dto.kind !== SellMoreDocumentKind.INVOICE
            ? dto.kind
            : photo
              ? SellMoreDocumentKind.PHOTO
              : SellMoreDocumentKind.OTHER;
    const s3Key = `sell-more/uploads/${randomUUID()}.${type.ext}`;
    const doc = await this.prisma.sellMoreDocument.create({
      data: { organisationId: caller.organisationId, purpose: dto.purpose, kind, s3Key, contentType, sizeBytes: dto.sizeBytes, createdByUserId: caller.userId },
    });
    return { documentId: doc.publicId, uploadUrl: await this.s3.createPrivatePut(s3Key, contentType, dto.sizeBytes), headers: { 'Content-Type': contentType } };
  }

  /** Checks what was really uploaded: a program renamed to .pdf, or a file over the limit, is deleted. */
  async complete(caller: SellMoreCaller, publicId: string): Promise<DocView> {
    const doc = await this.prisma.sellMoreDocument.findFirst({ where: { publicId, organisationId: caller.organisationId, createdByUserId: caller.userId } });
    if (!doc) throw sellMoreError('NOT_FOUND');
    if (doc.status === SellMoreDocumentStatus.READY) return docView(doc);
    const type = TYPES[doc.contentType];
    if (!(await this.s3.inspect(doc.s3Key))) throw sellMoreError('FILE_NOT_ALLOWED', 'The file didn’t arrive. Please upload it again.');
    // The upload link still works for a few minutes. Keep a copy under a new key and check the copy.
    const finalKey = `sell-more/files/${randomUUID()}.${type.ext}`;
    await this.s3.copyKey(doc.s3Key, finalKey);
    const file = await this.s3.inspect(finalKey);
    const ok = file !== null && file.sizeBytes > 0 && file.sizeBytes <= MAX_FILE_BYTES && type.start.every((b, i) => file.start[i] === b);
    await this.remove(doc.s3Key);
    if (!ok) {
      await this.remove(finalKey);
      await this.prisma.sellMoreDocument.deleteMany({ where: { id: doc.id } });
      throw sellMoreError('FILE_NOT_ALLOWED');
    }
    return docView(await this.prisma.sellMoreDocument.update({ where: { id: doc.id }, data: { status: SellMoreDocumentStatus.READY, s3Key: finalKey, sizeBytes: file.sizeBytes } }));
  }

  async link(caller: SellMoreCaller, publicId: string) {
    const doc = await this.prisma.sellMoreDocument.findFirst({ where: { publicId, status: SellMoreDocumentStatus.READY }, include: { lot: { select: { siteId: true } }, order: true } });
    if (!doc || !(await this.mayOpen(caller, doc))) throw sellMoreError('NOT_FOUND');
    return this.linkFor(doc);
  }

  /** For Saveful admins; the route checks the role. */
  async adminLink(publicId: string) {
    const doc = await this.prisma.sellMoreDocument.findFirst({ where: { publicId, status: SellMoreDocumentStatus.READY } });
    if (!doc) throw sellMoreError('NOT_FOUND');
    return this.linkFor(doc);
  }

  /** The caller's own finished uploads that aren't used yet, for a lot, an invoice or a delivery report. */
  async unused(tx: Tx, caller: SellMoreCaller, purpose: SellMoreDocumentPurpose, publicIds: readonly string[]): Promise<SellMoreDocument[]> {
    const ids = [...new Set(publicIds)];
    if (!ids.length) return [];
    const docs = await tx.sellMoreDocument.findMany({ where: { publicId: { in: ids }, organisationId: caller.organisationId, purpose, status: SellMoreDocumentStatus.READY, lotId: null, orderId: null } });
    if (docs.length !== ids.length) throw sellMoreError('FILE_NOT_ALLOWED', 'One of the files isn’t ready. Please upload it again.');
    return docs;
  }

  /** Uploads never finished or never used, after a day. */
  async sweepUnused(): Promise<number> {
    const rows = await this.prisma.sellMoreDocument.findMany({
      where: { createdAt: { lt: new Date(this.clock.now().getTime() - UNUSED_AFTER_MS) }, lotId: null, orderId: null },
      take: 200,
      orderBy: { id: 'asc' },
    });
    for (const d of rows) {
      const gone = await this.prisma.sellMoreDocument.deleteMany({ where: { id: d.id, lotId: null, orderId: null } });
      if (gone.count) await this.remove(d.s3Key);
    }
    return rows.length;
  }

  private async mayOpen(caller: SellMoreCaller, doc: Prisma.SellMoreDocumentGetPayload<{ include: { lot: { select: { siteId: true } }; order: true } }>): Promise<boolean> {
    const own = doc.organisationId === caller.organisationId;
    if (doc.order) {
      const { sellerOrganisationId, sellerSiteId, buyerOrganisationId, buyerSiteId } = doc.order;
      if (sellerOrganisationId === caller.organisationId) return (caller.maySell || caller.viewOnly) && this.access.inReach(caller, sellerSiteId);
      return buyerOrganisationId === caller.organisationId && (caller.mayBuy || caller.viewOnly) && this.access.inReach(caller, buyerSiteId);
    }
    if (own) return doc.lot ? (caller.maySell || caller.viewOnly) && this.access.inReach(caller, doc.lot.siteId) : doc.createdByUserId === caller.userId;
    if (doc.lotId === null || !(caller.mayBuy || caller.viewOnly)) return false;
    const orders = await this.prisma.sellMoreOrder.findMany({ where: { lotId: doc.lotId, buyerOrganisationId: caller.organisationId, status: { in: REVEALED } }, select: { buyerSiteId: true } });
    return orders.some((o) => this.access.inReach(caller, o.buyerSiteId));
  }

  private async linkFor(doc: SellMoreDocument) {
    const ext = TYPES[doc.contentType]?.ext ?? 'bin';
    const name = `${DOCUMENT_LABEL[doc.kind].toLowerCase().replace(/\s+/g, '-')}.${ext}`;
    return { url: await this.s3.createPrivateGet(doc.s3Key, name, doc.contentType, LINK_SECONDS), expiresAt: new Date(this.clock.now().getTime() + LINK_SECONDS * 1000).toISOString() };
  }

  private async remove(key: string): Promise<void> {
    try {
      await this.s3.deleteKey(key);
    } catch (err) {
      this.logger.warn(`Could not delete an unused Sell More file: ${(err as Error).message}`);
    }
  }
}

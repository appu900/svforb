import { Injectable } from '@nestjs/common';
import { FoodDateType, Prisma, Product, ProductKind, ProductScope, SellMoreDocument, SellMoreDocumentPurpose, SellMoreListingStatus, StockLot } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { localDateAt } from '../../connections/connection.schedule';
import { SaversClock } from '../../savers/savers-clock';
import { StockService } from '../../savers/stock/stock.service';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { lockLot } from '../common/locks';
import { Packaging, batchKey, kgNumber, packagingLabel, quantity, toUnits, weightKg } from '../common/packaging';
import { likePattern, pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreTx, Tx } from '../common/sell-more-tx';
import { cleanText } from '../common/text-guard';
import { dateOnly, productView } from '../common/views';
import { MAX_LOT_DOCUMENTS, SellMoreDocumentsService, docView } from '../documents/documents.service';
import { errorCodeOf, sellMoreError } from '../sell-more.errors';
import { CreateLotDto, InventoryQueryDto, LotsQueryDto, UpdateLotDto } from './inventory.dto';

/** Used only for sites with no time zone of their own. */
export const DEFAULT_TIMEZONE = 'Australia/Melbourne';

/** Listings that still hold the lot open for buyers. */
export const OPEN_LISTING: SellMoreListingStatus[] = [SellMoreListingStatus.SCHEDULED, SellMoreListingStatus.LIVE, SellMoreListingStatus.PAUSED, SellMoreListingStatus.SOLD_OUT];

const LOT_INCLUDE = {
  product: true,
  site: { select: { id: true, name: true, organisationName: true, timezone: true } },
  documents: { where: { status: 'READY' }, orderBy: { id: 'asc' } },
  listings: { where: { status: { not: SellMoreListingStatus.DRAFT } }, orderBy: { id: 'desc' }, select: { publicId: true, status: true } },
} satisfies Prisma.StockLotInclude;
export type LotRow = Prisma.StockLotGetPayload<{ include: typeof LOT_INCLUDE }>;

export const availableUnits = (l: Pick<StockLot, 'totalUnits' | 'listedUnits' | 'soldUnits' | 'movedOutUnits' | 'pendingReturnUnits'>): number =>
  l.totalUnits - l.listedUnits - l.soldUnits - l.movedOutUnits - l.pendingReturnUnits;

/** My Inventory (M02) and stock lots (M03). R-SM-INV-01..08. */
@Injectable()
export class SellMoreLotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly tx: SellMoreTx,
    private readonly stock: StockService,
    private readonly documents: SellMoreDocumentsService,
    private readonly clock: SaversClock,
  ) {}

  private visible(caller: SellMoreCaller, siteId: number | { in: number[] } | undefined): Prisma.ProductWhereInput {
    const site = siteId !== undefined ? { siteId } : {};
    return {
      organisationId: caller.organisationId,
      kind: ProductKind.ITEM,
      // An archived product stays on the list while there is stock of it.
      OR: [{ archivedAt: null }, { stockLots: { some: { organisationId: caller.organisationId, ...site } } }],
      ...(siteId !== undefined ? { AND: [{ OR: [{ scope: ProductScope.ORG }, { siteId }] }] } : {}),
    };
  }

  /** "12 products" on M01: the same products as M02 lists. */
  async productCount(caller: SellMoreCaller, siteId?: number): Promise<number> {
    return this.prisma.product.count({ where: this.visible(caller, await this.access.siteFilter(caller, siteId)) });
  }

  async inventory(caller: SellMoreCaller, q: InventoryQueryDto) {
    this.access.requireView(caller, 'SELLER');
    const siteId = await this.access.siteFilter(caller, q.siteId);
    const p = pageOf(q);
    const lotWhere: Prisma.StockLotWhereInput = { organisationId: caller.organisationId, ...(siteId !== undefined ? { siteId } : {}) };
    const visible = this.visible(caller, siteId);
    const like = q.q ? likePattern(q.q).slice(1, -1) : null;
    const where: Prisma.ProductWhereInput = like
      ? {
          AND: [
            visible,
            {
              OR: [
                { name: { contains: like, mode: 'insensitive' } },
                { sku: { contains: like, mode: 'insensitive' } },
                { stockLots: { some: { ...lotWhere, batchKey: { contains: batchKey(like) } } } },
              ],
            },
          ],
        }
      : visible;
    const [total, rows, products, lots] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({ where, include: { stockLots: { where: lotWhere } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: p.skip, take: p.take }),
      this.prisma.product.count({ where: visible }),
      this.prisma.stockLot.count({ where: lotWhere }),
    ]);
    return {
      ...paged(
        rows.map((r) => {
          const packaging = { unitsPerCarton: r.itemsPerCarton, cartonsPerPallet: r.cartonsPerPallet };
          const left = r.stockLots.reduce((sum, l) => sum + l.totalUnits - l.soldUnits - l.movedOutUnits, 0);
          // Lots can have their own packaging; the total then uses the first lot's.
          const lotPackaging = r.stockLots.length ? r.stockLots[0] : packaging;
          return { product: productView(r), packagingLabel: packagingLabel(packaging), lotCount: r.stockLots.length, stock: r.stockLots.length ? quantity(left, lotPackaging) : null };
        }),
        total,
        p,
      ),
      totals: { products, lots },
    };
  }

  async list(caller: SellMoreCaller, q: LotsQueryDto) {
    this.access.requireView(caller, 'SELLER');
    const siteId = await this.access.siteFilter(caller, q.siteId);
    const p = pageOf(q);
    const like = q.q ? likePattern(q.q).slice(1, -1) : null;
    const where: Prisma.StockLotWhereInput = {
      organisationId: caller.organisationId,
      ...(siteId !== undefined ? { siteId } : {}),
      ...(q.productId ? { product: { publicId: q.productId } } : {}),
      ...(like
        ? { OR: [{ batchKey: { contains: batchKey(like) } }, { product: { name: { contains: like, mode: 'insensitive' } } }, { product: { sku: { contains: like, mode: 'insensitive' } } }] }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockLot.count({ where }),
      this.prisma.stockLot.findMany({ where, include: LOT_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: p.skip, take: p.take }),
    ]);
    return paged(rows.map((l) => this.view(caller, l)), total, p);
  }

  async get(caller: SellMoreCaller, publicId: string) {
    this.access.requireView(caller, 'SELLER');
    const lot = await this.prisma.stockLot.findFirst({ where: { publicId, organisationId: caller.organisationId }, include: LOT_INCLUDE });
    if (!lot || !this.access.inReach(caller, lot.siteId)) throw sellMoreError('NOT_FOUND');
    return this.view(caller, lot);
  }

  async create(caller: SellMoreCaller, dto: CreateLotDto, req: SellMoreRequest) {
    this.access.requirePerson(caller, 'SELLER');
    const site = await this.access.requireSite(caller, dto.siteId);
    const publicId = await this.tx.once(req, caller.organisationId, 'lot.create', dto, async (tx) => {
      const product = await this.usableProduct(tx, caller.organisationId, dto.productId, dto.siteId);
      const packaging = this.packaging(dto, { unitsPerCarton: product.itemsPerCarton, cartonsPerPallet: product.cartonsPerPallet });
      const totalUnits = toUnits(dto, packaging);
      const details = this.dates(dto, site.timezone);
      const docs = await this.documents.unused(tx, caller, SellMoreDocumentPurpose.LOT, dto.documentIds ?? []);
      await this.stock.lock(product.id, dto.siteId, tx);
      const lot = await this.unique(() =>
        tx.stockLot.create({
          data: {
            organisationId: caller.organisationId,
            siteId: dto.siteId,
            productId: product.id,
            batchNumber: dto.batchNumber,
            batchKey: batchKey(dto.batchNumber),
            ...details,
            condition: dto.condition,
            surplusReason: dto.surplusReason,
            locationNote: cleanText(dto.locationNote),
            ...packaging,
            netWeightKg: product.netWeightKg,
            totalUnits,
            createdByUserId: caller.userId,
          },
        }),
      );
      if (docs.length) await tx.sellMoreDocument.updateMany({ where: { id: { in: docs.map((d) => d.id) } }, data: { lotId: lot.id } });
      await this.stock.adjustIfTracked(product.id, dto.siteId, totalUnits, { type: 'STOCK_LOT', id: lot.publicId }, caller.userId, tx);
      return lot.publicId;
    });
    return this.get(caller, publicId);
  }

  async update(caller: SellMoreCaller, publicId: string, dto: UpdateLotDto) {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.own(caller, publicId);
    await this.tx.run(async (tx) => {
      await this.stock.lock(found.productId, found.siteId, tx);
      const lot = await lockLot(tx, found.id);
      if (lot.version !== dto.version) throw sellMoreError('VERSION_CONFLICT', null, { version: lot.version });
      if ((dto.productId !== undefined && dto.productId !== lot.product.publicId) || (dto.siteId !== undefined && dto.siteId !== lot.siteId)) {
        throw sellMoreError('LOT_IN_USE', 'The product and site of a stock lot can’t change. Add a new lot instead.');
      }
      const used = lot.listedUnits + lot.soldUnits + lot.movedOutUnits + lot.pendingReturnUnits;
      const wasListed = used > 0 || (await tx.sellMoreListing.count({ where: { lotId: lot.id, publishedAt: { not: null } } })) > 0;

      const packaging = this.packaging(dto, lot);
      const details = this.dates(
        {
          foodDateType: dto.foodDateType ?? lot.foodDateType,
          foodDate: dto.foodDate !== undefined ? dto.foodDate : dateOnly(lot.foodDate),
          conditionNote: dto.conditionNote !== undefined ? dto.conditionNote : lot.conditionNote,
        },
        lot.site.timezone,
        wasListed,
      );
      const next = {
        batchNumber: dto.batchNumber ?? lot.batchNumber,
        batchKey: batchKey(dto.batchNumber ?? lot.batchNumber),
        ...details,
        condition: dto.condition ?? lot.condition,
        surplusReason: dto.surplusReason ?? lot.surplusReason,
        ...packaging,
      };
      // Buyers saw these details: once a lot has been listed only its quantity, location and documents change.
      const fixed =
        next.batchNumber !== lot.batchNumber ||
        next.foodDateType !== lot.foodDateType ||
        dateOnly(next.foodDate) !== dateOnly(lot.foodDate) ||
        next.conditionNote !== lot.conditionNote ||
        next.condition !== lot.condition ||
        next.unitsPerCarton !== lot.unitsPerCarton ||
        next.cartonsPerPallet !== lot.cartonsPerPallet;
      if (wasListed && fixed) throw sellMoreError('LOT_IN_USE', 'This stock has been listed, so only its quantity, location and documents can change.');

      const resized = dto.pallets !== undefined || dto.cartons !== undefined || dto.units !== undefined;
      const totalUnits = resized ? toUnits(dto, packaging) : lot.totalUnits;
      if (totalUnits < used) throw sellMoreError('LOT_IN_USE', null, { minimum: quantity(used, packaging) });
      if (dto.documentIds) await this.setDocuments(tx, caller, lot.id, dto.documentIds);
      await this.unique(() =>
        tx.stockLot.update({
          where: { id: lot.id },
          data: { ...next, ...(dto.locationNote !== undefined ? { locationNote: cleanText(dto.locationNote) } : {}), totalUnits, version: { increment: 1 } },
        }),
      );
      await this.adjust(lot, totalUnits - lot.totalUnits, caller.userId, tx);
    });
    return this.get(caller, publicId);
  }

  /** Only a lot that was never listed; its drafts go with it. */
  async remove(caller: SellMoreCaller, publicId: string): Promise<void> {
    this.access.requirePerson(caller, 'SELLER');
    const found = await this.own(caller, publicId);
    await this.tx.run(async (tx) => {
      await this.stock.lock(found.productId, found.siteId, tx);
      const lot = await lockLot(tx, found.id);
      const listed = await tx.sellMoreListing.count({ where: { lotId: lot.id, OR: [{ status: { not: SellMoreListingStatus.DRAFT } }, { publishedAt: { not: null } }] } });
      if (listed || availableUnits(lot) !== lot.totalUnits) throw sellMoreError('LOT_IN_USE', 'This stock has been listed, so it can’t be removed.');
      await tx.sellMoreListing.deleteMany({ where: { lotId: lot.id } });
      await tx.stockLot.delete({ where: { id: lot.id } });
      await this.adjust(lot, -lot.totalUnits, caller.userId, tx);
    });
  }

  view(caller: SellMoreCaller, l: LotRow) {
    const q = (units: number) => quantity(units, l);
    const available = availableUnits(l);
    const write = caller.maySell;
    const listed = l.listings.length > 0;
    return {
      id: l.publicId,
      version: l.version,
      product: productView(l.product),
      siteId: l.siteId,
      siteName: l.site.name ?? l.site.organisationName,
      locationNote: l.locationNote,
      batchNumber: l.batchNumber,
      foodDateType: l.foodDateType,
      foodDate: dateOnly(l.foodDate),
      conditionNote: l.conditionNote,
      condition: l.condition,
      surplusReason: l.surplusReason,
      unitsPerCarton: l.unitsPerCarton,
      cartonsPerPallet: l.cartonsPerPallet,
      total: q(l.totalUnits),
      listed: q(l.listedUnits),
      sold: q(l.soldUnits),
      movedOut: q(l.movedOutUnits),
      available: q(available),
      netWeightKg: kgNumber(weightKg(l.totalUnits, l.netWeightKg)),
      documents: l.documents.map((d) => docView(d)),
      openListingId: l.listings.find((x) => OPEN_LISTING.includes(x.status))?.publicId ?? null,
      actions: [
        ...(write ? ['EDIT'] : []),
        ...(write && !listed && available === l.totalUnits ? ['DELETE'] : []),
        ...(write && available > 0 ? ['CREATE_LISTING'] : []),
        ...((listed || l.soldUnits > 0) && caller.mayRecall ? ['RECALL'] : []),
      ],
    };
  }

  static readonly include = LOT_INCLUDE;

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private async own(caller: SellMoreCaller, publicId: string) {
    const lot = await this.prisma.stockLot.findFirst({ where: { publicId, organisationId: caller.organisationId }, select: { id: true, siteId: true, productId: true } });
    if (!lot || !this.access.inReach(caller, lot.siteId)) throw sellMoreError('NOT_FOUND');
    return lot;
  }

  private async usableProduct(tx: Tx, organisationId: number, publicId: string, siteId: number): Promise<Product> {
    const product = await tx.product.findFirst({ where: { publicId, organisationId, kind: ProductKind.ITEM, archivedAt: null, OR: [{ siteId: null }, { siteId }] } });
    if (!product) throw sellMoreError('NOT_FOUND', 'Choose a product of this site.');
    return product;
  }

  private packaging(dto: { unitsPerCarton?: number | null; cartonsPerPallet?: number | null }, fallback: Packaging): Packaging {
    const unitsPerCarton = dto.unitsPerCarton !== undefined ? dto.unitsPerCarton : fallback.unitsPerCarton;
    const cartonsPerPallet = dto.cartonsPerPallet !== undefined ? dto.cartonsPerPallet : fallback.cartonsPerPallet;
    if (cartonsPerPallet && !unitsPerCarton) throw sellMoreError('PACKAGING_REQUIRED', 'Add how many products are in a carton.');
    return { unitsPerCarton, cartonsPerPallet };
  }

  /** R-SM-INV-04. A date in the past is only accepted when it was already on the lot. */
  private dates(v: { foodDateType: FoodDateType; foodDate?: string | null; conditionNote?: string | null }, timezone: string | null, keep = false) {
    const conditionNote = cleanText(v.conditionNote);
    if (v.foodDateType === FoodDateType.NOT_APPLICABLE) {
      if (!conditionNote || conditionNote.length < 3) throw sellMoreError('INVALID_DATES', 'With no date, add a short note such as “Ripen 5–7 days”.');
      return { foodDateType: v.foodDateType, foodDate: null, conditionNote };
    }
    const date = v.foodDate ? new Date(`${v.foodDate}T00:00:00Z`) : null;
    if (!date || Number.isNaN(date.getTime()) || dateOnly(date) !== v.foodDate) throw sellMoreError('INVALID_DATES', 'Add the date printed on the stock.');
    if (!keep && date.getTime() < localDateAt(timezone ?? DEFAULT_TIMEZONE, this.clock.now()).getTime()) throw sellMoreError('INVALID_DATES', 'This date has already passed.');
    return { foodDateType: v.foodDateType, foodDate: date, conditionNote };
  }

  private async setDocuments(tx: Tx, caller: SellMoreCaller, lotId: number, publicIds: string[]): Promise<void> {
    const wanted = [...new Set(publicIds)];
    if (wanted.length > MAX_LOT_DOCUMENTS) throw sellMoreError('FILE_NOT_ALLOWED', `A lot can have up to ${MAX_LOT_DOCUMENTS} documents.`);
    const current: SellMoreDocument[] = await tx.sellMoreDocument.findMany({ where: { lotId } });
    const fresh = await this.documents.unused(tx, caller, SellMoreDocumentPurpose.LOT, wanted.filter((id) => !current.some((d) => d.publicId === id)));
    // Taken off the lot; the daily clean-up deletes the file.
    await tx.sellMoreDocument.updateMany({ where: { lotId, publicId: { notIn: wanted } }, data: { lotId: null } });
    if (fresh.length) await tx.sellMoreDocument.updateMany({ where: { id: { in: fresh.map((d) => d.id) } }, data: { lotId } });
  }

  private async adjust(lot: Pick<StockLot, 'productId' | 'siteId' | 'publicId'>, delta: number, userId: number, tx: Tx): Promise<void> {
    try {
      await this.stock.adjustIfTracked(lot.productId, lot.siteId, delta, { type: 'STOCK_LOT', id: lot.publicId }, userId, tx);
    } catch (err) {
      if (errorCodeOf(err) === 'SAVERS_INVALID_QUANTITY') throw sellMoreError('LOT_IN_USE', 'This stock is listed or offered somewhere else, so it can’t be lowered this far.');
      throw err;
    }
  }

  /** Unique product + site + batch (R-SM-INV-05), decided by the database so two at once can't both win. */
  private async unique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw sellMoreError('DUPLICATE_BATCH');
      throw err;
    }
  }
}

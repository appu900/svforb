import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FoodType, Prisma, Product, ProductKind, ProductScope } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { S3Service } from '../../../uploads/s3/s3.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { SaversClock } from '../savers-clock';
import { invalidPrice, marketNotLive } from '../savers.errors';
import { StockService, StockSummary } from '../stock/stock.service';
import { allergenOptions, customCategoryFor } from '../taxonomy.constants';
import { ProductAccessPolicy, ProductCaller } from './product-access';
import {
  SaversCreateProductDto,
  SaversProductGetQueryDto,
  SaversProductListQueryDto,
  SaversUpdateProductDto,
} from './products.dto';

/** S3 folder for product photos (same bucket as Connect listing photos). */
export const PRODUCT_PHOTO_FOLDER = 'savers/products';

const PHOTO_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

/** CONTRACT B.2 list row. */
export interface SaversProductRow {
  id: string;
  kind: ProductKind;
  name: string;
  description: string;
  categoryKey: string;
  customCategory: string | null;
  foodType: FoodType;
  imageUrl: string | null;
  referencePriceMinor: number | null;
  saverPriceMinor: number | null;
  netWeightKg: number | null;
  storage: string;
  allergens: string[];
  mayContainAllergens: boolean;
  typicalContents: string[];
  scope: ProductScope;
  siteId: number | null;
  lastListedAt: string | null;
}

/** CONTRACT B.2 `GET /savers/products/:id` (B04C). `stock` is null when no site applies. */
export interface SaversProductDetail extends SaversProductRow {
  dietary: string[];
  storageNotes: string | null;
  itemsPerCarton: number | null;
  cartonsPerPallet: number | null;
  sku: string | null;
  gtin: string | null;
  createdAt: string;
  updatedAt: string;
  stock: StockSummary | null;
}

export interface SaversProductPage {
  rows: SaversProductRow[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

/**
 * My Products (SPEC §5.1, R-PRD-01..04, CONTRACT B.2). Shared foundation #3: no Savers module switch here.
 * Visibility: ORG products at every site of the organisation, SITE products at their own site (R-PRD-04).
 * Archived products are hidden everywhere.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProductAccessPolicy,
    private readonly stock: StockService,
    private readonly markets: MarketSettingsService,
    private readonly clock: SaversClock,
    private readonly s3: S3Service,
  ) {}

  async list(caller: ProductCaller, query: SaversProductListQueryDto): Promise<SaversProductPage> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    if (query.siteId !== undefined) await this.access.assertSiteInReach(caller, query.siteId);

    const visibility = this.visibility(caller, query.siteId);
    if (!visibility) return { rows: [], pagination: { page, pageSize, total: 0, totalPages: 0 } };

    const where: Prisma.ProductWhereInput = {
      organisationId: caller.organisationId,
      archivedAt: null,
      ...(query.kind ? { kind: query.kind } : {}),
      AND: [visibility, ...(query.q ? [searchFilter(query.q)] : [])],
    };
    const [total, products] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        // B04B "Recently used" first, then the newest.
        orderBy: [{ lastListedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      rows: products.map(toRow),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async get(caller: ProductCaller, publicId: string, query: SaversProductGetQueryDto): Promise<SaversProductDetail> {
    const product = await this.findVisible(caller, publicId);
    const stockSiteId = await this.stockSite(caller, product, query.siteId);
    const stock = stockSiteId === null ? null : await this.stock.summary(product.id, stockSiteId);
    return toDetail(product, stock);
  }

  async create(caller: ProductCaller, dto: SaversCreateProductDto): Promise<SaversProductDetail> {
    if (dto.scope === ProductScope.SITE) {
      if (dto.siteId === undefined) throw new BadRequestException('siteId is required for a SITE product.');
      await this.access.assertCanWriteSite(caller, dto.siteId);
    } else {
      if (dto.siteId !== undefined) throw new BadRequestException('Shared library (ORG) products have no siteId.');
      this.access.assertCanWriteOrg(caller);
    }
    const siteId = dto.scope === ProductScope.SITE ? (dto.siteId ?? null) : null;

    const data = {
      kind: dto.kind,
      name: dto.name,
      description: dto.description,
      categoryKey: dto.categoryKey,
      customCategory: customCategoryFor(dto.categoryKey, dto.customCategory),
      foodType: dto.foodType,
      imageUrl: dto.imageUrl ?? null,
      typicalContents: dto.typicalContents ?? [],
      allergens: unique(dto.allergens ?? []),
      mayContainAllergens: dto.mayContainAllergens ?? false,
      dietary: unique(dto.dietary ?? []),
      storage: dto.storage,
      storageNotes: emptyToNull(dto.storageNotes),
      netWeightKg: dto.netWeightKg ?? null,
      itemsPerCarton: dto.itemsPerCarton ?? null,
      cartonsPerPallet: dto.cartonsPerPallet ?? null,
      sku: emptyToNull(dto.sku),
      gtin: emptyToNull(dto.gtin),
      defaultReferencePriceMinor: dto.referencePriceMinor ?? null,
      defaultSaverPriceMinor: dto.saverPriceMinor ?? null,
    };
    await this.validate(caller.organisationId, siteId, data);

    const product = await this.prisma.product.create({
      data: {
        ...data,
        organisationId: caller.organisationId,
        siteId,
        scope: dto.scope,
        createdByUserId: caller.userId,
      },
    });
    const stock = siteId === null ? null : await this.stock.summary(product.id, siteId);
    return toDetail(product, stock);
  }

  async update(caller: ProductCaller, publicId: string, dto: SaversUpdateProductDto): Promise<SaversProductDetail> {
    const product = await this.findVisible(caller, publicId);
    await this.assertCanWrite(caller, product);

    const changes: Prisma.ProductUpdateInput = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.description !== undefined) changes.description = dto.description;
    if (dto.categoryKey !== undefined) changes.categoryKey = dto.categoryKey;
    if (dto.categoryKey !== undefined || dto.customCategory !== undefined) {
      changes.customCategory = customCategoryFor(
        dto.categoryKey ?? product.categoryKey,
        dto.customCategory !== undefined ? dto.customCategory : product.customCategory,
      );
    }
    if (dto.foodType !== undefined) changes.foodType = dto.foodType;
    if (dto.imageUrl !== undefined) changes.imageUrl = dto.imageUrl;
    if (dto.typicalContents !== undefined) changes.typicalContents = dto.typicalContents;
    if (dto.allergens !== undefined) changes.allergens = unique(dto.allergens);
    if (dto.mayContainAllergens !== undefined) changes.mayContainAllergens = dto.mayContainAllergens;
    if (dto.dietary !== undefined) changes.dietary = unique(dto.dietary);
    if (dto.storage !== undefined) changes.storage = dto.storage;
    if (dto.storageNotes !== undefined) changes.storageNotes = emptyToNull(dto.storageNotes);
    if (dto.netWeightKg !== undefined) changes.netWeightKg = dto.netWeightKg;
    if (dto.itemsPerCarton !== undefined) changes.itemsPerCarton = dto.itemsPerCarton;
    if (dto.cartonsPerPallet !== undefined) changes.cartonsPerPallet = dto.cartonsPerPallet;
    if (dto.sku !== undefined) changes.sku = emptyToNull(dto.sku);
    if (dto.gtin !== undefined) changes.gtin = emptyToNull(dto.gtin);
    if (dto.referencePriceMinor !== undefined) changes.defaultReferencePriceMinor = dto.referencePriceMinor;
    if (dto.saverPriceMinor !== undefined) changes.defaultSaverPriceMinor = dto.saverPriceMinor;

    // Rules apply to the product as it will be after the change.
    await this.validate(product.organisationId, product.siteId, {
      kind: product.kind,
      foodType: dto.foodType ?? product.foodType,
      typicalContents: dto.typicalContents ?? product.typicalContents,
      // Only new allergen answers are checked against the market; stored ones were checked when saved.
      allergens: dto.allergens ?? [],
      defaultReferencePriceMinor:
        dto.referencePriceMinor !== undefined ? dto.referencePriceMinor : product.defaultReferencePriceMinor,
      defaultSaverPriceMinor: dto.saverPriceMinor !== undefined ? dto.saverPriceMinor : product.defaultSaverPriceMinor,
    });

    const updated = await this.prisma.product.update({ where: { id: product.id }, data: changes });
    const stockSiteId = await this.stockSite(caller, updated, undefined);
    return toDetail(updated, stockSiteId === null ? null : await this.stock.summary(updated.id, stockSiteId));
  }

  /** DELETE = archive (R-PRD-02): hidden from lists and GET; existing listings keep their snapshot. */
  async archive(caller: ProductCaller, publicId: string): Promise<void> {
    const product = await this.findVisible(caller, publicId);
    await this.assertCanWrite(caller, product);
    await this.prisma.product.update({ where: { id: product.id }, data: { archivedAt: this.clock.now() } });
  }

  /** Presigned S3 PUT for a product photo; the client PUTs the file, then saves `url` as imageUrl. */
  async presignPhoto(caller: ProductCaller, contentType: string): Promise<{ uploadUrl: string; url: string }> {
    this.access.assertCanWriteAny(caller);
    const mime = contentType.trim().toLowerCase();
    const ext = PHOTO_TYPES[mime];
    if (!ext) throw new BadRequestException('Only JPEG, PNG, WebP or HEIC images can be uploaded.');
    return this.s3.createPresignedPut(PRODUCT_PHOTO_FOLDER, mime === 'image/jpg' ? 'image/jpeg' : mime, ext);
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  /** ORG products plus SITE products of the visible sites; null = the caller sees no site at all. */
  private visibility(caller: ProductCaller, siteId?: number): Prisma.ProductWhereInput | null {
    if (siteId !== undefined) return { OR: [{ scope: ProductScope.ORG }, { siteId }] };
    if (caller.reach === null) return {};
    if (caller.reach.length === 0) return null;
    return { OR: [{ scope: ProductScope.ORG }, { siteId: { in: caller.reach } }] };
  }

  /** The product, if it exists, is not archived and is visible to the caller; otherwise 404. */
  private async findVisible(caller: ProductCaller, publicId: string): Promise<Product> {
    const product = await this.prisma.product.findFirst({
      where: { publicId, organisationId: caller.organisationId, archivedAt: null },
    });
    if (!product) throw new NotFoundException('Product not found');
    const visible =
      product.siteId !== null
        ? await this.access.isSiteInReach(caller, product.siteId)
        : caller.reach === null || caller.reach.length > 0;
    if (!visible) throw new NotFoundException('Product not found');
    return product;
  }

  private async assertCanWrite(caller: ProductCaller, product: Product): Promise<void> {
    if (product.siteId !== null) await this.access.assertCanWriteSite(caller, product.siteId);
    else this.access.assertCanWriteOrg(caller);
  }

  /**
   * B04C stock site: a SITE product's own site; for an ORG product the requested site, else the token's site when
   * in reach, else the only site in reach; otherwise none (stock null).
   */
  private async stockSite(caller: ProductCaller, product: Product, requested?: number): Promise<number | null> {
    if (product.siteId !== null) {
      if (requested !== undefined && requested !== product.siteId) throw new NotFoundException('Product not found');
      return product.siteId;
    }
    if (requested !== undefined) {
      await this.access.assertSiteInReach(caller, requested);
      return requested;
    }
    if (caller.tokenSiteId !== null && (await this.access.isSiteInReach(caller, caller.tokenSiteId))) {
      return caller.tokenSiteId;
    }
    if (caller.reach?.length === 1) return caller.reach[0];
    return null;
  }

  /** Business rules beyond the DTO (SPEC §5.1). */
  private async validate(
    organisationId: number,
    siteId: number | null,
    p: {
      kind: ProductKind;
      foodType: FoodType;
      typicalContents: string[];
      allergens: string[];
      defaultReferencePriceMinor: number | null;
      defaultSaverPriceMinor: number | null;
    },
  ): Promise<void> {
    if (p.foodType === FoodType.MIXED && p.kind !== ProductKind.BAG) {
      throw new BadRequestException('Mixed contents is only for Saver Bags.');
    }
    if (p.kind === ProductKind.ITEM && p.typicalContents.length) {
      throw new BadRequestException('Typical contents are only for Saver Bags.');
    }
    if (
      p.defaultReferencePriceMinor !== null &&
      p.defaultSaverPriceMinor !== null &&
      p.defaultSaverPriceMinor >= p.defaultReferencePriceMinor
    ) {
      throw invalidPrice('The Saver price must be lower than the normal price or minimum value.', {
        referencePriceMinor: p.defaultReferencePriceMinor,
        saverPriceMinor: p.defaultSaverPriceMinor,
      });
    }
    if (p.allergens.length) {
      const marketCode = await this.marketCode(organisationId, siteId);
      if (!marketCode) throw marketNotLive({ siteId });
      const { settings } = await this.markets.resolve(marketCode, this.clock.now());
      const known = new Set(allergenOptions(settings.allergenLabels).map((a) => a.key));
      const unknown = p.allergens.filter((a) => !known.has(a));
      if (unknown.length) throw new BadRequestException(`Unknown allergens: ${unknown.join(', ')}`);
    }
  }

  /** Market for allergen labels: the site's market; for ORG products the org region, else its first site's. */
  async marketCode(organisationId: number, siteId: number | null): Promise<string | null> {
    if (siteId !== null) {
      try {
        return (await this.markets.marketForSite(siteId)).code;
      } catch {
        return null;
      }
    }
    const org = await this.prisma.organisation.findUnique({ where: { id: organisationId }, select: { region: true } });
    if (org?.region && (await this.markets.getMarket(org.region))) return org.region;
    const site = await this.prisma.site.findFirst({
      where: { organisationId, marketCode: { not: null } },
      orderBy: { id: 'asc' },
      select: { marketCode: true },
    });
    return site?.marketCode ?? null;
  }
}

function searchFilter(q: string): Prisma.ProductWhereInput {
  return {
    OR: [
      { name: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
      { sku: { contains: q, mode: 'insensitive' } },
    ],
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function emptyToNull(value: string | null | undefined): string | null {
  return value ? value : null;
}

export function toRow(p: Product): SaversProductRow {
  return {
    id: p.publicId,
    kind: p.kind,
    name: p.name,
    description: p.description,
    categoryKey: p.categoryKey,
    customCategory: p.customCategory,
    foodType: p.foodType,
    imageUrl: p.imageUrl,
    referencePriceMinor: p.defaultReferencePriceMinor,
    saverPriceMinor: p.defaultSaverPriceMinor,
    netWeightKg: p.netWeightKg === null ? null : Number(p.netWeightKg.toString()),
    storage: p.storage,
    allergens: p.allergens,
    mayContainAllergens: p.mayContainAllergens,
    typicalContents: p.typicalContents,
    scope: p.scope,
    siteId: p.siteId,
    lastListedAt: p.lastListedAt?.toISOString() ?? null,
  };
}

export function toDetail(p: Product, stock: StockSummary | null): SaversProductDetail {
  return {
    ...toRow(p),
    dietary: p.dietary,
    storageNotes: p.storageNotes,
    itemsPerCarton: p.itemsPerCarton,
    cartonsPerPallet: p.cartonsPerPallet,
    sku: p.sku,
    gtin: p.gtin,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    stock,
  };
}

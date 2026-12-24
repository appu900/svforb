import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FoodType, StorageKind } from '@prisma/client';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { SaversClock } from '../savers-clock';
import { marketNotLive } from '../savers.errors';
import {
  CUSTOM_CATEGORY_MAX,
  SAVERS_CATEGORIES,
  SAVERS_DIETARY,
  SAVERS_FOOD_DATE_TYPES,
  SAVERS_FOOD_TYPES,
  SAVERS_STANDARD_IMAGE_KEYS,
  SAVERS_STORAGE_KINDS,
  SaversCategoryKey,
  TaxonomyOption,
  allergenOptions,
} from '../taxonomy.constants';
import { ProductCaller, ProductAccessPolicy } from './product-access';
import { ProductsService } from './products.service';

/** CONTRACT B.2 `GET /savers/taxonomy`. */
export interface SaversTaxonomy {
  categories: TaxonomyOption[];
  foodTypes: FoodType[];
  foodDateTypes: string[];
  storageKinds: StorageKind[];
  allergens: TaxonomyOption[];
  dietary: TaxonomyOption[];
  standardImages: { categoryKey: string; url: string }[];
  /** Longest `customCategory` (category OTHER); its presence tells clients the field is supported. */
  customCategoryMaxLength: number;
}

/** Standard images with a configured S3 key; categories without one are left out (fallback none). */
export function standardImages(
  keys: Readonly<Partial<Record<SaversCategoryKey, string>>>,
  baseUrl: string,
): { categoryKey: string; url: string }[] {
  return SAVERS_CATEGORIES.filter((c) => keys[c.key]).map((c) => ({
    categoryKey: c.key,
    url: `${baseUrl}/${keys[c.key]}`,
  }));
}

@Injectable()
export class TaxonomyService {
  constructor(
    private readonly access: ProductAccessPolicy,
    private readonly products: ProductsService,
    private readonly markets: MarketSettingsService,
    private readonly clock: SaversClock,
    private readonly config: ConfigService,
  ) {}

  /** Market-aware: allergens come from the site's market (or the organisation's when no site is given). */
  async taxonomy(caller: ProductCaller, siteId?: number): Promise<SaversTaxonomy> {
    if (siteId !== undefined) await this.access.assertSiteInReach(caller, siteId);
    const marketCode = await this.products.marketCode(caller.organisationId, siteId ?? null);
    if (!marketCode) throw marketNotLive(siteId !== undefined ? { siteId } : undefined);
    const { settings } = await this.markets.resolve(marketCode, this.clock.now());

    return {
      categories: SAVERS_CATEGORIES.map((c) => ({ key: c.key, label: c.label })),
      foodTypes: [...SAVERS_FOOD_TYPES],
      foodDateTypes: [...SAVERS_FOOD_DATE_TYPES],
      storageKinds: [...SAVERS_STORAGE_KINDS],
      allergens: allergenOptions(settings.allergenLabels),
      dietary: SAVERS_DIETARY.map((d) => ({ key: d.key, label: d.label })),
      standardImages: standardImages(SAVERS_STANDARD_IMAGE_KEYS, this.bucketUrl()),
      customCategoryMaxLength: CUSTOM_CATEGORY_MAX,
    };
  }

  /** Same URL form as S3Service. */
  private bucketUrl(): string {
    const bucket = this.config.get<string>('AWS_S3_BUCKET') ?? 'default-bucket-name';
    return `https://${bucket}.s3.${this.config.get<string>('AWS_REGION')}.amazonaws.com`;
  }
}

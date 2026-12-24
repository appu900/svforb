import { FoodType, StorageKind } from '@prisma/client';
import { AllergenLabel } from '../marketplace-core/markets/market.types';

/**
 * Savers product taxonomy (SPEC §5.4, CONTRACT B.2 `GET /savers/taxonomy`). Code-served, like the MFC taxonomy.
 * Shared by products (S3), listings (S5), CSV import (S14c) and consumer discovery filters (C02.3).
 * Allergens are per market (MarketSettingVersion.allergenLabels); everything else is fixed here.
 */

export interface TaxonomyOption {
  key: string;
  label: string;
}

/** B05C.1 category dropdown, in screen order. */
export const SAVERS_CATEGORIES = [
  { key: 'SANDWICHES_WRAPS', label: 'Sandwiches & Wraps' },
  { key: 'BAKERY', label: 'Bakery' },
  { key: 'FRUIT_VEG', label: 'Fruit & Vegetables' },
  { key: 'DAIRY_EGGS', label: 'Dairy & Eggs' },
  { key: 'MEAT_SEAFOOD', label: 'Meat & Seafood' },
  { key: 'PREPARED_MEALS', label: 'Prepared Meals' },
  { key: 'PANTRY', label: 'Pantry & Dry Goods' },
  { key: 'DRINKS', label: 'Drinks' },
  { key: 'OTHER', label: 'Other' },
] as const satisfies readonly TaxonomyOption[];

export type SaversCategoryKey = (typeof SAVERS_CATEGORIES)[number]['key'];

export const SAVERS_CATEGORY_KEYS: readonly string[] = SAVERS_CATEGORIES.map((c) => c.key);

/** With category OTHER a business may name its own category (optional). Insights and filters still count it as OTHER. */
export const CUSTOM_CATEGORY_MAX = 40;

/** What to store: only OTHER keeps a typed category, and blank means none. */
export function customCategoryFor(categoryKey: string, value: string | null | undefined): string | null {
  return categoryKey === 'OTHER' && value ? value : null;
}

/** MIXED is only valid for bags (SPEC §5.1). */
export const SAVERS_FOOD_TYPES: readonly FoodType[] = [FoodType.READY_TO_EAT, FoodType.INGREDIENT, FoodType.MIXED];

export const SAVERS_FOOD_DATE_TYPES = ['USE_BY', 'BEST_BEFORE', 'NOT_APPLICABLE'] as const;

export const SAVERS_STORAGE_KINDS: readonly StorageKind[] = [StorageKind.AMBIENT, StorageKind.CHILLED, StorageKind.FROZEN];

/**
 * Dietary tags. DRAFT: SPEC and the designs do not define this list yet; keys and labels await sign-off (S3 report).
 * Listings show a dietary tag only when the business set it explicitly (R-LST-08).
 */
export const SAVERS_DIETARY = [
  { key: 'VEGETARIAN', label: 'Vegetarian' },
  { key: 'VEGAN', label: 'Vegan' },
  { key: 'GLUTEN_FREE', label: 'Gluten free' },
  { key: 'DAIRY_FREE', label: 'Dairy free' },
  { key: 'HALAL', label: 'Halal' },
] as const satisfies readonly TaxonomyOption[];

export const SAVERS_DIETARY_KEYS: readonly string[] = SAVERS_DIETARY.map((d) => d.key);

/**
 * Standard Saveful images per category: S3 object keys in the uploads bucket. A category with no key has no
 * standard image (fallback none) and is left out of `standardImages`. Fill these in when the images are uploaded.
 */
export const SAVERS_STANDARD_IMAGE_KEYS: Readonly<Partial<Record<SaversCategoryKey, string>>> = {
  // S14b: one standard Saveful image per category, in the app's S3 bucket. Upload the files to these keys before
  // release (DEPLOYMENT.md); a category removed from this map simply has no standard image.
  SANDWICHES_WRAPS: 'savers/standard-images/sandwiches-wraps.jpg',
  BAKERY: 'savers/standard-images/bakery.jpg',
  FRUIT_VEG: 'savers/standard-images/fruit-veg.jpg',
  DAIRY_EGGS: 'savers/standard-images/dairy-eggs.jpg',
  MEAT_SEAFOOD: 'savers/standard-images/meat-seafood.jpg',
  PREPARED_MEALS: 'savers/standard-images/prepared-meals.jpg',
  PANTRY: 'savers/standard-images/pantry.jpg',
  DRINKS: 'savers/standard-images/drinks.jpg',
  OTHER: 'savers/standard-images/other.jpg',
};

/**
 * API allergen keys are the market's seeded keys in upper case (`tree_nuts` → `TREE_NUTS`), matching every other
 * taxonomy key and CONTRACT B.3. Labels are the market's, unchanged.
 */
export function allergenOptions(labels: readonly AllergenLabel[]): TaxonomyOption[] {
  return labels.map((a) => ({ key: a.key.toUpperCase(), label: a.label }));
}

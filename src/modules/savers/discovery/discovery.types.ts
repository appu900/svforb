import { FoodDateType, FoodType, ProductKind, StorageKind, VenueType } from '@prisma/client';

export const DISCOVER_SORTS = ['NEAREST', 'ENDING_SOON', 'BIGGEST_SAVING', 'LOWEST_PRICE'] as const;
export type DiscoverSort = (typeof DISCOVER_SORTS)[number];
export const DISCOVER_COLLECTION = ['NOW', 'TODAY', 'TOMORROW', 'ANY'] as const;
export type DiscoverCollection = (typeof DISCOVER_COLLECTION)[number];
export const DISCOVER_USE_BY = ['ANY', 'TODAY', 'TOMORROW'] as const;
export type DiscoverUseBy = (typeof DISCOVER_USE_BY)[number];

/** R-DSC-01: default radius; sv1 lets people choose 1–25 km. */
export const DISCOVER_DEFAULT_RADIUS_KM = 5;
export const DISCOVER_MAX_RADIUS_KM = 25;
export const SITES_BATCH_MAX = 100;

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** CONTRACT §C discover filters (R-DSC-03), already validated. */
export interface DiscoverFilters {
  point: GeoPoint;
  radiusKm: number;
  q?: string;
  kind?: ProductKind;
  categories?: string[];
  foodType?: FoodType;
  businessTypes?: VenueType[];
  collection: DiscoverCollection;
  maxPriceMinor?: number;
  minSavingPct?: number;
  useBy: DiscoverUseBy;
  dietary?: string[];
  siteIds?: number[];
  sort: DiscoverSort;
  page: number;
  pageSize: number;
}

/** R-DSC-02 card (CONTRACT §C "Card"). */
export interface SaversCard {
  id: string;
  siteRef: string;
  siteName: string;
  businessName: string;
  businessType: VenueType | null;
  kind: ProductKind;
  name: string;
  imageUrl: string | null;
  categoryKey: string;
  foodType: FoodType;
  referencePriceMinor: number;
  saverPriceMinor: number;
  savingMinor: number;
  savingPct: number;
  currency: string;
  remaining: number;
  collectionStart: string;
  collectionEnd: string;
  siteTimezone: string;
  lat: number;
  lng: number;
  distanceMeters: number | null;
}

export interface SaversOfferSite {
  siteRef: string;
  name: string;
  businessName: string;
  businessType: VenueType | null;
  address: string;
  postcode: string | null;
  lat: number | null;
  lng: number | null;
  siteTimezone: string;
  collectionInstructions: string | null;
}

/** C06A/C06B offer detail (CONTRACT §C). */
export interface SaversOfferDetail extends SaversCard {
  description: string;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  typicalContents: string[];
  storage: StorageKind;
  instructions: string | null;
  foodDateType: FoodDateType;
  foodDate: string | null;
  foodDateTime: string | null;
  maxPerCustomer: number | null;
  site: SaversOfferSite;
}

export interface Paginated<T> {
  rows: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface SaversShop {
  siteRef: string;
  name: string;
  businessName: string;
  businessType: VenueType | null;
  address: string;
  postcode: string | null;
  lat: number | null;
  lng: number | null;
  siteTimezone: string;
  distanceMeters: number | null;
  offers: Paginated<SaversCard>;
}

export interface SaversShopSummary {
  siteRef: string;
  name: string;
  businessName: string;
  businessType: VenueType | null;
  distanceMeters: number | null;
  liveOfferCount: number;
}

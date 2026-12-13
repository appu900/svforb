import { FoodDateType, FoodType, FulfilmentType, PaymentFailureReason, ProductKind, SaversOrderStatus, StorageKind, VenueType } from '@prisma/client';
import { z } from 'zod';

/**
 * CONTRACT §C / §F shapes as zod schemas (TESTING §5). `.strict()` everywhere: an extra field fails the spec, so a
 * response can never carry a field CONTRACT does not list. Specs parse real responses with these, and
 * `npm run savers:contract:write` writes the same responses to contracts/fixtures/ for sv1 and the apps.
 */
const isoDateTime = z.string().datetime({ offset: true });
const siteRef = z.string().regex(/^site_\d+$/);
const minor = z.number().int();
const nullableVenue = z.nativeEnum(VenueType).nullable();

export const PaginationSchema = z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int(), totalPages: z.number().int() }).strict();

export const SaversCardSchema = z
  .object({
    id: z.string().min(1),
    siteRef,
    siteName: z.string(),
    businessName: z.string(),
    businessType: nullableVenue,
    kind: z.nativeEnum(ProductKind),
    name: z.string(),
    imageUrl: z.string().nullable(),
    categoryKey: z.string(),
    foodType: z.nativeEnum(FoodType),
    referencePriceMinor: minor,
    saverPriceMinor: minor,
    savingMinor: minor,
    savingPct: z.number().int(),
    currency: z.string().length(3),
    remaining: z.number().int().positive(),
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    siteTimezone: z.string(),
    lat: z.number(),
    lng: z.number(),
    distanceMeters: z.number().int().nonnegative().nullable(),
  })
  .strict();

export const DiscoverResponseSchema = z.object({ rows: z.array(SaversCardSchema), pagination: PaginationSchema }).strict();

export const OfferSiteSchema = z
  .object({
    siteRef,
    name: z.string(),
    businessName: z.string(),
    businessType: nullableVenue,
    address: z.string(),
    postcode: z.string().nullable(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
    siteTimezone: z.string(),
    collectionInstructions: z.string().nullable(),
  })
  .strict();

export const OfferDetailSchema = SaversCardSchema.extend({
  description: z.string(),
  allergens: z.array(z.string()),
  mayContainAllergens: z.boolean(),
  dietary: z.array(z.string()),
  typicalContents: z.array(z.string()),
  storage: z.nativeEnum(StorageKind),
  instructions: z.string().nullable(),
  foodDateType: z.nativeEnum(FoodDateType),
  foodDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  foodDateTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  maxPerCustomer: z.number().int().positive().nullable(),
  site: OfferSiteSchema,
}).strict();

export const ShopSchema = z
  .object({
    siteRef,
    name: z.string(),
    businessName: z.string(),
    businessType: nullableVenue,
    address: z.string(),
    postcode: z.string().nullable(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
    siteTimezone: z.string(),
    distanceMeters: z.number().int().nonnegative().nullable(),
    offers: DiscoverResponseSchema,
  })
  .strict();

export const ShopSummarySchema = z
  .object({
    siteRef,
    name: z.string(),
    businessName: z.string(),
    businessType: nullableVenue,
    distanceMeters: z.number().int().nonnegative().nullable(),
    liveOfferCount: z.number().int().nonnegative(),
  })
  .strict();

export const SitesBatchResponseSchema = z.object({ rows: z.array(ShopSummarySchema) }).strict();

export const ErrorBodySchema = z
  .object({ statusCode: z.number().int(), code: z.string(), message: z.string(), details: z.record(z.unknown()).optional() })
  .strict();

// ─── §F events ──────────────────────────────────────────────────────────────

/** `savers.listing.published` / `savers.listing.restocked` data. */
export const ListingEventDataSchema = z
  .object({
    listingId: z.string().min(1),
    siteRef,
    orgId: z.number().int(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
    categoryKey: z.string(),
    foodType: z.nativeEnum(FoodType),
    kind: z.nativeEnum(ProductKind),
    saverPriceMinor: minor,
    referencePriceMinor: minor,
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    siteTimezone: z.string().nullable(),
    isRelist: z.boolean(),
    isNewRetailer: z.boolean(),
  })
  .strict();

export const EventEnvelopeSchema = z
  .object({ eventId: z.string().uuid(), type: z.string().startsWith('savers.'), occurredAt: isoDateTime, version: z.literal(1), data: z.record(z.unknown()) })
  .strict();

export const EventsBatchSchema = z.object({ events: z.array(EventEnvelopeSchema).min(1).max(50) }).strict();

/** §F reply from sv1. Anything not in `accepted` is retried. */
export const EventsAcceptedSchema = z.object({ accepted: z.array(z.string()) });

/** §F order line, shared by `paid` and (S8) `collected`. */
export const OrderEventLineSchema = z
  .object({
    lineId: z.string().min(1),
    name: z.string(),
    quantity: z.number().int().positive(),
    kind: z.nativeEnum(ProductKind),
    foodType: z.nativeEnum(FoodType),
    categoryKey: z.string(),
    referencePriceMinor: minor,
    unitPriceMinor: minor,
    netWeightKg: z.number().nullable(),
    productId: z.string().nullable(),
    foodDateType: z.nativeEnum(FoodDateType),
    foodDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  })
  .strict();

/** §F `savers.order.paid` data (S7b; receipt R-ORD-10). */
export const OrderPaidDataSchema = z
  .object({
    orderId: z.string().min(1),
    reference: z.string().regex(/^SV-[0-9A-HJKMNP-TV-Z]{6}$/),
    purchaserRef: z.string().regex(/^usr_[0-9a-f]{24}$/),
    fulfilmentType: z.nativeEnum(FulfilmentType),
    siteName: z.string(),
    lines: z.array(OrderEventLineSchema).min(1),
    totalMinor: minor,
    savingMinor: minor,
    currency: z.string().length(3),
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    siteTimezone: z.string().nullable(),
    receipt: z
      .object({ businessName: z.string(), abn: z.string().nullable(), gstMinor: minor, gstRegistered: z.boolean() })
      .strict(),
  })
  .strict();

/** Data schema per event type built so far (S8+ add theirs). */
export const EVENT_DATA_SCHEMAS: Record<string, z.ZodTypeAny> = {
  'savers.listing.published': ListingEventDataSchema,
  'savers.listing.restocked': ListingEventDataSchema,
  'savers.order.paid': OrderPaidDataSchema,
};

/** §C checkout response 201 (S7). */
export const CheckoutResponseSchema = z
  .object({
    orderId: z.string().min(1),
    reference: z.string().regex(/^SV-[0-9A-HJKMNP-TV-Z]{6}$/),
    totalMinor: z.number().int().nonnegative(),
    currency: z.string().length(3),
    savingMinor: z.number().int().nonnegative(),
    reservationExpiresAt: z.string().datetime(),
    payment: z
      .object({
        provider: z.string(),
        clientSecret: z.string().min(1),
        customerId: z.string().min(1),
        ephemeralKeySecret: z.string().min(1),
        merchantCountry: z.string().length(2),
      })
      .strict(),
  })
  .strict();

/** §C payment-status response (C.3, S7b). */
export const PaymentStatusSchema = z
  .object({
    orderId: z.string().min(1),
    reference: z.string().regex(/^SV-[0-9A-HJKMNP-TV-Z]{6}$/),
    status: z.nativeEnum(SaversOrderStatus),
    failureReason: z.nativeEnum(PaymentFailureReason).nullable(),
  })
  .strict();

/** §C saved cards (S7b): a plain array, not paginated. */
export const SavedCardsSchema = z.array(
  z.object({ id: z.string().min(1), brand: z.string(), last4: z.string(), expMonth: z.number().int().nullable(), expYear: z.number().int().nullable() }).strict(),
);

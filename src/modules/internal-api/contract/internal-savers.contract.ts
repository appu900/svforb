import {
  CollectionInviteKind,
  OrderIssueState,
  OrderRefundState,
  CollectionInviteStatus,
  FoodDateType,
  GiftState,
  FoodType,
  FulfilmentType,
  PaymentFailureReason,
  ProductKind,
  ReceiptAckState,
  RedemptionMethod,
  SaversOrderStatus,
  StorageKind,
  VenueType,
} from '@prisma/client';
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

const consumerRef = z.string().regex(/^usr_[0-9a-f]{24}$/);

/** §F `savers.order.collected` data (S8). */
export const OrderCollectedDataSchema = z
  .object({
    orderId: z.string().min(1),
    purchaserRef: consumerRef,
    foodRecipientRef: consumerRef,
    /** null for a staff handover: svforb does not know who stood at the counter */
    collectorRef: consumerRef.nullable(),
    method: z.nativeEnum(RedemptionMethod),
    collectedAt: isoDateTime,
    currency: z.string().length(3),
    totalMinor: minor,
    savingMinor: minor,
    lines: z.array(OrderEventLineSchema).min(1),
    receiptAckRequired: z.boolean(),
  })
  .strict();

/** §F `savers.order.receipt_acknowledged` data (S8). */
export const ReceiptAcknowledgedDataSchema = z.object({ orderId: z.string().min(1), foodRecipientRef: consumerRef }).strict();

/** §F `savers.order.no_show` (S8b). */
export const NoShowDataSchema = z.object({ orderId: z.string().min(1), purchaserRef: consumerRef }).strict();

/** §F `savers.order.cancelled` (S9). `reason` is null when none was given. */
export const OrderCancelledDataSchema = z
  .object({
    orderId: z.string().min(1),
    purchaserRef: consumerRef,
    by: z.enum(['CONSUMER', 'BUSINESS', 'ADMIN']),
    reason: z.string().nullable(),
    refundMinor: minor,
  })
  .strict();

/** §F `savers.order.refunded` (S9): sent when the provider confirms a refund. */
export const OrderRefundedDataSchema = z
  .object({
    orderId: z.string().min(1),
    purchaserRef: consumerRef,
    refundMinor: z.number().int().positive(),
    totalRefundedMinor: z.number().int().positive(),
    partial: z.boolean(),
  })
  .strict();

/** §F `savers.gift.updated` (S10a): ACCEPTED / DECLINED carry the recipient's ref; EXPIRED has none. */
export const GiftUpdatedDataSchema = z
  .object({ orderId: z.string().min(1), purchaserRef: consumerRef, recipientRef: consumerRef.optional(), state: z.nativeEnum(GiftState) })
  .strict();

/** §F `savers.gift.reminder_due` (S10a, R-GFT-06). */
export const GiftReminderDueDataSchema = z.object({ orderId: z.string().min(1), purchaserRef: consumerRef }).strict();

/** §F `savers.issue.updated` (S11c): sent on every status change after the report; sv1 pushes on RESOLVED. */
export const IssueUpdatedDataSchema = z
  .object({
    issueId: z.string().min(1),
    orderId: z.string().min(1),
    purchaserRef: consumerRef,
    status: z.enum(['OPEN', 'AWAITING_BUSINESS', 'AWAITING_ADMIN', 'RESOLVED']),
    resolution: z.string().optional(),
    refundMinor: z.number().int().nonnegative().optional(),
  })
  .strict();

/** §F `savers.recall.issued` (S11c, R-ORD-36): purchaserRefs = purchasers and gift recipients, once each. */
export const RecallIssuedDataSchema = z
  .object({
    recallId: z.string().min(1),
    orderIds: z.array(z.string().min(1)).min(1),
    purchaserRefs: z.array(consumerRef).min(1),
    productName: z.string().min(1),
    reason: z.string().min(1),
    instructions: z.string().min(1),
    businessName: z.string().min(1),
  })
  .strict();

/** Data schema per event type built so far (S8b+ add theirs). */
export const EVENT_DATA_SCHEMAS: Record<string, z.ZodTypeAny> = {
  'savers.listing.published': ListingEventDataSchema,
  'savers.listing.restocked': ListingEventDataSchema,
  'savers.order.paid': OrderPaidDataSchema,
  'savers.order.collected': OrderCollectedDataSchema,
  'savers.order.receipt_acknowledged': ReceiptAcknowledgedDataSchema,
  'savers.order.no_show': NoShowDataSchema,
  'savers.order.cancelled': OrderCancelledDataSchema,
  'savers.order.refunded': OrderRefundedDataSchema,
  'savers.gift.updated': GiftUpdatedDataSchema,
  'savers.gift.reminder_due': GiftReminderDueDataSchema,
  'savers.issue.updated': IssueUpdatedDataSchema,
  'savers.recall.issued': RecallIssuedDataSchema,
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

/** §C C.4 order status (S8). */
export const ConsumerOrderStatusSchema = z
  .object({
    orderId: z.string().min(1),
    status: z.nativeEnum(SaversOrderStatus),
    canSwipeNow: z.boolean(),
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    lateUntil: isoDateTime.nullable(),
    collectedAt: isoDateTime.nullable(),
    redemptionMethod: z.nativeEnum(RedemptionMethod).nullable(),
    receiptAckState: z.nativeEnum(ReceiptAckState),
  })
  .strict();

/** §C C.4 redeem and B.5 handover. */
export const RedemptionSchema = z.object({ status: z.literal('COLLECTED'), collectedAt: isoDateTime }).strict();
export const ReceiptAckSchema = z.object({ receiptAckState: z.literal('ACKNOWLEDGED') }).strict();

// ─── B.5 collections (business; no consumer PII, R-COL-11) ─────────────────────

const lineQty = z.object({ name: z.string(), quantity: z.number().int().positive(), kind: z.nativeEnum(ProductKind), imageUrl: z.string().nullable() }).strict();
const shortRefSchema = z.string().regex(/^#[0-9A-HJKMNP-TV-Z]{4}$/);
const collectionOrder = z
  .object({ orderId: z.string().min(1), shortRef: shortRefSchema, lines: z.array(lineQty), paymentStatus: z.literal('PAID'), giftOrNominee: z.boolean() })
  .strict();

export const CollectionsSchema = z
  .object({
    siteTimezone: z.string(),
    justCollected: z.array(
      z.object({ orderId: z.string(), shortRef: shortRefSchema, lines: z.array(lineQty), collectedAt: isoDateTime, method: z.nativeEnum(RedemptionMethod) }).strict(),
    ),
    awaiting: z.array(z.object({ windowStart: isoDateTime, windowEnd: isoDateTime, orders: z.array(collectionOrder) }).strict()),
    afterWindow: z
      .object({
        inGrace: z.array(z.object({ orderId: z.string(), shortRef: shortRefSchema, lines: z.array(lineQty), graceEndsAt: isoDateTime, windowStart: isoDateTime, windowEnd: isoDateTime }).strict()),
        noShows: z.array(
          z.object({ orderId: z.string(), shortRef: shortRefSchema, lines: z.array(lineQty), windowStart: isoDateTime, windowEnd: isoDateTime, listingId: z.string().nullable() }).strict(),
        ),
      })
      .strict(),
    counts: z.object({ awaitingOrders: z.number().int(), itemsToPrepare: z.number().int() }).strict(),
  })
  .strict();

export const PreparationSchema = z
  .object({
    orders: z.number().int(),
    items: z.number().int(),
    windows: z.array(z.object({ windowStart: isoDateTime, windowEnd: isoDateTime, items: z.number().int(), products: z.array(lineQty) }).strict()),
  })
  .strict();

export const VerifiedOrderSchema = collectionOrder.extend({ collectionStart: isoDateTime, collectionEnd: isoDateTime, lateUntil: isoDateTime.nullable() }).strict();
export const AllowLateSchema = z.object({ orderId: z.string().min(1), lateUntil: isoDateTime }).strict();

/** §C C.5 cancel-preview (S9). */
export const CancelPreviewSchema = z
  .object({
    orderId: z.string().min(1),
    canCancel: z.boolean(),
    cancelCutoffAt: isoDateTime,
    refundMinor: minor,
    currency: z.string().length(3),
    siteTimezone: z.string(),
    blockedReason: z.enum(['TOO_LATE', 'NOT_CANCELLABLE']).nullable(),
  })
  .strict();

/** §C C.5 cancel (S9). */
export const CancelResultSchema = z
  .object({ orderId: z.string().min(1), status: z.literal('CANCELLED_BY_CONSUMER'), refundMinor: minor, currency: z.string().length(3) })
  .strict();

/** §C C.6 invite create (S10a). */
export const InviteCreatedSchema = z
  .object({
    inviteId: z.string().min(1),
    kind: z.nativeEnum(CollectionInviteKind),
    url: z.string().regex(/^https:\/\/.+\/savers\/(collect|gift)\/[A-Za-z0-9_-]{43}$/),
    expiresAt: isoDateTime,
  })
  .strict();

/** §C C.6 invite revoke / decline (S10a). */
export const InviteStatusSchema = z.object({ inviteId: z.string().min(1), status: z.nativeEnum(CollectionInviteStatus) }).strict();

/** §C C.6 invite accept (S10a). */
export const InviteAcceptedSchema = z.object({ orderId: z.string().min(1), role: z.enum(['NOMINEE', 'GIFT_RECIPIENT']) }).strict();

/** §C C.6 invite resolve, C09 (S10a). No money field at all (R-GFT-03): `.strict()` fails on any. */
export const InviteResolvedSchema = z
  .object({
    inviteId: z.string().min(1),
    kind: z.nativeEnum(CollectionInviteKind),
    status: z.nativeEnum(CollectionInviteStatus),
    senderName: z.string().nullable(),
    recipientName: z.string().nullable(),
    message: z.string().nullable(),
    orderReference: z.string().regex(/^SV-[0-9A-Z]{6}$/),
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    siteTimezone: z.string(),
    expiresAt: isoDateTime,
    site: z
      .object({
        name: z.string(),
        businessName: z.string(),
        address: z.string().nullable(),
        lat: z.number().nullable(),
        lng: z.number().nullable(),
        collectionInstructions: z.string().nullable(),
      })
      .strict(),
    lines: z.array(
      z
        .object({
          name: z.string(),
          quantity: z.number().int().positive(),
          kind: z.nativeEnum(ProductKind),
          foodType: z.nativeEnum(FoodType),
          categoryKey: z.string(),
          allergens: z.array(z.string()),
          mayContainAllergens: z.boolean(),
          dietary: z.array(z.string()),
          foodDateType: z.nativeEnum(FoodDateType),
          foodDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        })
        .strict(),
    ),
  })
  .strict();

const consumerStatusLabel = z.enum([
  'ISSUE_REPORTED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED', 'NO_SHOW', 'COLLECTED',
  'GIFT_AWAITING_ACCEPTANCE', 'GIFT_DECLINED', 'GIFT_EXPIRED', 'GIFT_ACCEPTED', 'READY_TO_COLLECT', 'COLLECTION_NOT_OPEN',
]);
const orderRole = z.enum(['PURCHASER', 'NOMINEE', 'GIFT_RECIPIENT']);

/** §C C.7 My Orders row (S10b). `totalMinor` / `currency` absent for a gift recipient. */
export const ConsumerOrderRowSchema = z
  .object({
    orderId: z.string().min(1),
    reference: z.string().regex(/^SV-[0-9A-Z]{6}$/),
    status: z.nativeEnum(SaversOrderStatus),
    consumerStatusLabel,
    role: orderRole,
    fulfilmentType: z.nativeEnum(FulfilmentType),
    siteName: z.string(),
    siteTimezone: z.string(),
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    lines: z.array(z.object({ name: z.string(), quantity: z.number().int().positive() }).strict()),
    totalMinor: minor.optional(),
    currency: z.string().length(3).optional(),
    gift: z.object({ state: z.nativeEnum(GiftState), recipientName: z.string().nullable() }).strict().nullable(),
    receiptAckState: z.nativeEnum(ReceiptAckState),
  })
  .strict();

export const ConsumerOrdersPageSchema = z.object({ rows: z.array(ConsumerOrderRowSchema), pagination: PaginationSchema }).strict();

/** §C C.7 order detail (S10b). */
export const ConsumerOrderDetailSchema = z
  .object({
    orderId: z.string().min(1),
    reference: z.string().regex(/^SV-[0-9A-Z]{6}$/),
    status: z.nativeEnum(SaversOrderStatus),
    consumerStatusLabel,
    fulfilmentType: z.nativeEnum(FulfilmentType),
    role: orderRole,
    site: z.object({ name: z.string(), address: z.string().nullable(), lat: z.number().nullable(), lng: z.number().nullable(), siteTimezone: z.string() }).strict(),
    lines: z.array(
      z
        .object({
          lineId: z.string().min(1),
          name: z.string(),
          quantity: z.number().int().positive(),
          kind: z.nativeEnum(ProductKind),
          foodType: z.nativeEnum(FoodType),
          categoryKey: z.string(),
          unitPriceMinor: minor.optional(),
          rating: z.number().int().min(1).max(5).nullable(),
        })
        .strict(),
    ),
    totalMinor: minor.optional(),
    currency: z.string().length(3).optional(),
    savingMinor: minor.optional(),
    collectionStart: isoDateTime,
    collectionEnd: isoDateTime,
    canSwipeNow: z.boolean(),
    canCancel: z.boolean(),
    cancelCutoffAt: isoDateTime.nullable(),
    code: z.string().regex(/^\d{6}$/).nullable(),
    gift: z.object({ state: z.nativeEnum(GiftState), recipientName: z.string().nullable(), message: z.string().nullable() }).strict().nullable(),
    refund: z.object({ state: z.nativeEnum(OrderRefundState), refundedMinor: minor }).strict().nullable(),
    issue: z.object({ state: z.nativeEnum(OrderIssueState) }).strict(),
    receiptAckState: z.nativeEnum(ReceiptAckState),
    rating: z.object({ allowed: z.boolean() }).strict(),
    receiptUrl: z.string().nullable(),
  })
  .strict();

/** §C C.8 rating (S10b). */
export const RatingResultSchema = z.object({ lineId: z.string().min(1), score: z.number().int().min(1).max(5) }).strict();

/** §C C.9 anonymise (S10b). */
export const AnonymiseResultSchema = z.object({ anonymisedAt: isoDateTime, cancelledOrders: z.number().int().nonnegative() }).strict();

/** §B B.4 close-preview (S9b, business JWT). */
export const ClosePreviewSchema = z
  .object({
    ordersToRefund: z.array(
      z
        .object({
          orderId: z.string().min(1),
          reference: z.string().regex(/^SV-[0-9A-HJKMNP-TV-Z]{6}$/),
          shortRef: z.string().regex(/^#[0-9A-HJKMNP-TV-Z]{4}$/),
          lines: z.array(z.object({ name: z.string(), quantity: z.number().int().positive() }).strict()).min(1),
          grossMinor: minor,
        })
        .strict(),
    ),
    listingsToPause: z.array(z.object({ id: z.string().min(1), name: z.string() }).strict()),
    feeChargedToBusinessMinorEstimate: minor,
  })
  .strict();

/** §B B.4 close-today (S9b): counts. */
export const CloseResultSchema = z.object({ refundedOrders: z.number().int().nonnegative(), pausedListings: z.number().int().nonnegative() }).strict();

/** §C C12.2 issue photo presign (S11c): `uploadId` is an opaque private key. */
export const IssuePresignSchema = z.object({ uploadId: z.string().regex(/^savers\/issues\/[0-9a-f]{32}\/[\w-]+\.(jpg|png|webp|heic|heif)$/), uploadUrl: z.string().url() }).strict();

/** §C C12.2 report response (S11c). */
export const IssueCreatedSchema = z
  .object({
    id: z.string().min(1),
    orderId: z.string().min(1),
    status: z.enum(['OPEN', 'AWAITING_BUSINESS', 'AWAITING_ADMIN', 'RESOLVED']),
    reason: z.enum(['NOT_AS_DESCRIBED', 'MISSING_ITEMS', 'QUALITY_OR_SAFETY', 'SHOP_CLOSED_OR_NOT_FOUND', 'OTHER']),
    reportedAt: isoDateTime,
  })
  .strict();

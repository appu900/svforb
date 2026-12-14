<!-- Synced copy of ~/Documents/saveful/savers-milestones/ARCHITECTURE.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — Architecture (v1.0)

Read with `SPEC.md` (rules) and `CONTRACT.md` (exact APIs/events).

## 1. Systems and ownership (decided 13 Dec 2026)

```
 ┌───────────────────────┐   JWT (svforb)    ┌──────────────────────────────────────────┐
 │ Saveful-Business (RN) │ ────────────────► │ svforb  (NestJS · Prisma · PostgreSQL     │
 │ retailer app B00–B24  │ ◄─ socket /savers │ + PostGIS · BullMQ/Redis · Stripe Connect)│
 └───────────────────────┘                   │                                          │
 ┌───────────────────────┐   JWT (svforb)    │  SOURCE OF TRUTH for: products, stock,    │
 │ Saveful-enterPrise    │ ────────────────► │  listings, orders, reservations,          │
 │ (Next.js, pure FE)    │                   │  collection codes & redemption, payments, │
 │ D01–D03, D05–D07,     │                   │  refunds, payouts, ledger, issues,        │
 │ browser listing,admin │                   │  outcomes, modules, fees, markets         │
 └───────────────────────┘                   └──────────────▲───────────────┬────────────┘
                                                            │ HMAC-signed   │ HMAC-signed
                                          internal API      │ requests      │ events (outbox →
                                          /api/v1/internal/ │               │ webhook, retried)
                                          savers/*          │               ▼
 ┌───────────────────────┐   JWT (sv1)       ┌──────────────┴───────────────────────────┐
 │ saveful-app (RN)      │ ────────────────► │ sv1  (NestJS · Mongoose · MongoDB · BullMQ)│
 │ consumer C01–C15      │                   │  BFF for consumer Savers calls + OWNS:     │
 └───────────────────────┘                   │  consumer identity, favourites, saved      │
                                             │  locations, discovery notification prefs,  │
 ┌───────────────────────┐  service key      │  push to consumers, My Kitchen adds,       │
 │ saveful-india-web     │ ───► sv1 (Mongo)  │  Savers savings records (My Savings),      │
 │ (Next.js admin) D04   │ ───► svforb       │  Make suggestions, ingredient mapping      │
 │                       │   /internal/      └────────────────────────────────────────────┘
 │                       │   analytics/savers   ▲
 └───────────────────────┘                      │ Stripe webhooks → svforb only
                                          ┌─────┴─────┐
                                          │  Stripe   │  Platform account (Saveful) +
                                          │  Connect  │  Express connected accounts (businesses)
                                          └───────────┘
```

Why svforb owns the marketplace: stock reservation, atomic redemption, refunds and **exactly-once payout**
must happen in one transactional database (brief §27 "Transaction integrity"). svforb already has PostGIS,
Stripe, BullMQ, the business identity, sites and Saveful Connect. sv1 keeps everything that is about the
consumer's own Saveful life (Kitchen, Make, savings, notifications, preferences).

**The consumer app never calls svforb directly.** It calls sv1 `/api/savers/*`; sv1 forwards to svforb with
a signed request carrying the consumer's sv1 user id.

## 2. svforb — new code layout

```
src/modules/
  marketplace-core/              # shared foundations (brief §35) — Savers now, Sell More later
    markets/                     # Market + effective-dated settings, resolver (SPEC §3)
    modules/                     # ProductModuleDef, OrgModule, SiteModule, effective-module resolver (#1)
    fees/                        # FeeSchedule, OrgFeeOverride, computeFee() pure (#2)
    catalogue/                   # Product, StockBalance, StockAllocation, StockMovement (#3)
    orders/                      # order-state-machine.ts per module (#4)
    verification/                # OrganisationVerification (#5)
    outcomes/                    # FoodOutcome ledger + reporting by pathway (#6)
    business-payments/           # saved business payment method via SetupIntent (#7)
  savers/
    activation/                  # B00, Stripe Connect onboarding links
    listings/                    # create/publish/edit/pause/withdraw/duplicate/recurring/bulk
    discovery/                   # PostGIS queries for consumers (called via internal API)
    checkout/                    # reservations, order create, PaymentIntent
    orders/                      # consumer order views, cancel, gifts, invites
    collections/                 # B11/B12, code verify, redemption, no-shows, late approval
    remaining/                   # B16, Connect handoff
    issues/                      # SupportIssue (C12.2, B24, admin)
    recalls/
    insights/                    # B17–B23, D01–D03 query layer + CSV
    admin/                       # platform admin Savers endpoints (D05 + tabs)
    notifications/               # business notification types → NotificationService
    savers.gateway.ts            # authenticated socket.io namespace /savers
  payments/                      # provider abstraction (brief §22 "no single-provider dependency")
    payment-provider.interface.ts
    stripe/                      # StripeConnectProvider, webhook controller (separate endpoint)
    ledger/                      # LedgerEntry, reconciliation job
    payouts/                     # payout + reversal jobs (idempotent)
  internal-api/                  # HMAC guard, /internal/savers/* controllers for sv1, analytics for india-web
  outbox/                        # OutboxEvent table, dispatcher worker, webhook delivery to sv1
```

Existing code reused (never forked): `PrismaService`, `NotificationService` (+ business Firebase app),
S3 presign (`src/uploads/s3`), `FoodListingService.createListing` (Connect handoff), enterprise scope /
`siteAccess` resolvers, `assertNotViewOnly`, `enterprise-audit.service` (`AuditLog`), `IdempotencyKey`,
`StripeWebhookEvent` dedupe, BullMQ queue/worker pattern (`onModuleInit` repeatables), http-cache domain map.

## 3. svforb — data model (Prisma, additive)

Conventions: Int autoincrement PKs like the rest of the schema, plus `publicId String @unique @default(cuid())`
on anything exposed to sv1/consumers; `@@map` snake_case; money as `Int` minor units + `currency String`;
timestamps `DateTime @db.Timestamptz(3)`; enums for statuses. All new tables live in the same
`prisma/schema.prisma`, in a clearly delimited `// ===== Saveful Savers & marketplace core =====` section.

```prisma
// ---- markets & modules & fees (foundations 1, 2) ----
model Market            { id, code @unique /*AU*/, name, currency, taxName, taxRateBps, timezoneDefault,
                          status MarketStatus /*DRAFT|LIVE|NOT_SET_UP*/, settings MarketSettingVersion[] }
model MarketSettingVersion { id, marketId, effectiveFrom, reason, changedByUserId, createdAt,
                          commissionBps, donationEnabled, donationShareBps, donationRecipientName,
                          estimatedFeeBps, estimatedFeeFixedMinor, cancellationCutoffMinutes,
                          noShowGraceMinutes, reservationTtlSeconds, issueReportWindowHours,
                          purchaseLimitsEnabled, defaultMaxPerCustomer?, minBagDiscountBps?,
                          minItemDiscountBps?, minOrderTotalMinor?, noShowFlagThreshold,
                          issueFlagThreshold, flagWindowDays, allergenLabels Json, dateRules Json
                          @@index([marketId, effectiveFrom]) }
model ProductModuleDef  { key ModuleKey @id /*MFC|CONNECT|SAVERS|SELL_MORE*/, name, scope ModuleScope,
                          billingKind, isActive }
model OrgModule         { id, organisationId, module ModuleKey, enabled, updatedByUserId, updatedAt
                          @@unique([organisationId, module]) }
model SiteModule        { id, siteId, module ModuleKey, enabled, updatedByUserId, updatedAt
                          @@unique([siteId, module]) }
model ModulePrice       { id, organisationId, siteId?, priceKey ModulePriceKey /*MFC|CONNECT|MFC_CONNECT|SELL_MORE*/,
                          amountMinor, currency, effectiveFrom, reason, createdBy }   // D06 prices, append-only
model SellMoreAgreement { id, organisationId, monthlyFeeMinor, creditAgainstCommission, commissionBps,
                          onboardingFeeMinor, effectiveFrom, reason }             // stored only (D06)
model FeeSchedule       { id, module ModuleKey, marketId, feeType FeeType /*COMMISSION|MONTHLY|ONBOARDING*/,
                          basis FeeBasis, calc FeeCalc /*FLAT_BPS|TIERED_MARGINAL|FIXED*/, rateBps?,
                          amountMinor?, tiers Json?, effectiveFrom, reason, createdByUserId }
model OrgFeeOverride    { id, organisationId, module, feeType, calc, rateBps?, amountMinor?, tiers Json?,
                          effectiveFrom, reason, createdByUserId }

// ---- verification (5) ----
model OrganisationVerification { id, organisationId @unique, abn?, abnStatus /*UNCHECKED|VALID|INVALID*/,
                          gstRegistered Boolean?, foodRegistrations Json /*[{state, number}]*/,
                          insuranceConfirmedAt?, insuranceConfirmedByUserId?, documents Json,
                          sellMoreStatus /*NONE|PENDING|APPROVED|REJECTED*/ @default(NONE), updatedAt }

// ---- catalogue & stock (3) ----
model Product           { id, publicId, organisationId, siteId?, scope ProductScope /*ORG|SITE*/,
                          kind ProductKind /*BAG|ITEM*/, name, description, categoryKey, foodType,
                          imageUrl?, typicalContents String[], allergens String[], mayContainAllergens,
                          dietary String[], storage StorageKind, storageNotes?, netWeightKg Decimal(10,3)?,
                          itemsPerCarton Int?, cartonsPerPallet Int?, sku?, gtin?,
                          defaultReferencePriceMinor?, defaultSaverPriceMinor?, archivedAt?, createdBy, timestamps
                          @@index([organisationId, kind, archivedAt]) }
model StockBalance      { id, productId, siteId, onHandUnits Int, updatedAt @@unique([productId, siteId]) }
model StockAllocation   { id, productId, siteId, pathway Pathway /*SAVERS|SELL_MORE|CONNECT|MFC*/,
                          sourceType, sourceId, units Int, status /*ACTIVE|RELEASED|CONSUMED*/, timestamps }
model StockMovement     { id, productId?, siteId, type /*LISTED|SOLD|WITHDRAWN|DONATED|RELISTED|ADJUSTED*/,
                          units, refType, refId, actorUserId?, createdAt }   // audit trail (brief §9.2)

// ---- Savers listings ----
model SaversActivation  { id, organisationId @unique, status /*NOT_STARTED|PENDING_VERIFICATION|ACTIVE|SUSPENDED*/,
                          termsVersion?, acceptedByUserId?, acceptedAt?, commissionBpsShown?, ip?, userAgent?,
                          foodSafetyDeclaredAt?, foodSafetyDeclaredByUserId?, suspendedReason? }
model PayoutAccount     { id, organisationId @unique, provider /*STRIPE*/, providerAccountId @unique,
                          chargesEnabled, payoutsEnabled, requirementsDue Json, status, updatedAt }
model SaversListing     { id, publicId, organisationId, siteId, productId?, relistOfId?, rootListingId,
                          kind, name, description, imageUrl?, categoryKey, foodType, allergens String[],
                          mayContainAllergens, dietary String[], typicalContents String[], storage, instructions?,
                          referencePriceMinor /*min retail value or normal price*/, saverPriceMinor, currency,
                          quantityTotal, quantitySold @default(0), quantityReserved @default(0),
                          quantityWithdrawn @default(0), quantityNoShowReleased @default(0) /*S11*/, maxPerCustomer?, batchNumber?,
                          availableFrom, collectionStart, collectionEnd, foodDateType, foodDate DateTime? @db.Date,
                          foodDateTime?, status SaversListingStatus, pausedReason?, endedAt?,
                          location Unsupported("geography(Point,4326)")?  /* copied from site */,
                          recurringRuleId?, createdByUserId, version Int @default(0), timestamps
                          @@index([status, collectionEnd]) @@index([siteId, status]) }
                          // + raw SQL GIST index on location, partial index WHERE status='LIVE'
                          // + CHECK (quantitySold + quantityReserved + quantityWithdrawn <= quantityTotal)
model ListingDeclaration { id, listingId, userId, termsVersion, acceptedAt, kind /*PUBLISH|RELIST|DONATE*/ }
model ListingEvent      { id, listingId, type, actorUserId?, before Json?, after Json?, createdAt }
model RecurringListingRule { id, siteId, productId, weekdays Int[], windowStartLocal, windowEndLocal,
                          saverPriceMinor, quantity, autoPublish, declarationRenewedAt, isActive }

// ---- consumers, orders, collection ----
model Consumer          { id, consumerRef @unique /*sv1 user id*/, displayName?, providerCustomerId?,
                          noShowCount90d Int @default(0), flaggedAt?, anonymisedAt?, timestamps }
model StockReservation  { id, listingId, orderId, units, expiresAt, status /*HELD|CONVERTED|RELEASED*/
                          @@index([status, expiresAt]) }
model SaversOrder       { id, publicId, reference @unique /*SV-XXXXXX*/, module ModuleKey @default(SAVERS),
                          organisationId, siteId, purchaserId /*Consumer*/, status SaversOrderStatus,
                          fulfilmentType, refundState, issueState, payoutState, receiptAckState, giftState?,
                          currency, grossMinor, taxMinor, feeMinor?, businessShareMinor?, savefulShareMinor?,
                          donationMinor?, refundedMinor @default(0),
                          // snapshots (R-MKT-02):
                          commissionBps, donationEnabled, donationShareBps, donationRecipientName,
                          cancellationCutoffMinutes, noShowGraceMinutes, taxRateBps, termsVersion,
                          collectionStart, collectionEnd, lateUntil?, paymentIntentId? @unique,
                          idempotencyKey, collectedAt?, redemptionMethod?, redeemedByType?, redeemedByRef?,
                          noShowAt?, cancelledAt?, cancelReason?, timestamps
                          @@unique([purchaserId, idempotencyKey]) @@index([siteId, status, collectionStart]) }
model SaversOrderLine   { id, orderId, listingId, productId?, name, kind, foodType, quantity,
                          unitPriceMinor, referencePriceMinor, netWeightKg?, batchNumber? }
model OrderEvent        { id, orderId, type, actorType /*CONSUMER|BUSINESS_USER|ADMIN|SYSTEM|PROVIDER*/,
                          actorRef?, data Json, createdAt }                    // full audit history
model CollectionCode    { id, orderId @unique, codeHash, codeCipher, siteId, status /*ACTIVE|USED|VOID*/ }
model CollectionAuthorisation { id, orderId, holderType /*PURCHASER|NOMINEE|GIFT_RECIPIENT*/, consumerId?,
                          status /*ACTIVE|REVOKED|USED|VOID*/, createdAt, revokedAt? }
model CollectionInvite  { id, publicId, orderId, kind /*NOMINEE|GIFT*/, tokenHash @unique, recipientName?,
                          message?, status /*READY|ACCEPTED|DECLINED|EXPIRED|REVOKED*/, acceptedByConsumerId?,
                          expiresAt, timestamps }
model ItemRating        { id, orderLineId, consumerId, score Int /*1..5*/, timestamps @@unique([orderLineId, consumerId]) }

// ---- money ----
model PaymentRecord     { id, orderId, provider, providerPaymentId @unique, status, amountMinor, feeMinor?,
                          chargeId?, balanceTxnId?, timestamps }
model Refund            { id, orderId, providerRefundId? @unique, amountMinor, reason /*CONSUMER_CANCEL|
                          BUSINESS_CANCEL|STORE_CLOSED|ISSUE_RESOLUTION|ADMIN|RECALL*/, businessCaused Boolean,
                          status, idempotencyKey @unique, createdByType, timestamps }
model Payout            { id, orderId, kind /*PAYOUT|REVERSAL*/, payoutAccountId, amountMinor, currency,
                          providerTransferId? @unique, providerPayoutId?, status /*PENDING|PROCESSING|PAID|FAILED*/,
                          failureCode?, attempts, idempotencyKey @unique, timestamps
                          @@unique([orderId, kind, idempotencyKey]) }
model BusinessCharge    { id, organisationId, orderId?, reason, amountMinor, status /*OPEN|NETTED|CHARGED|WAIVED*/,
                          settledByPayoutId?, timestamps }
model LedgerEntry       { id, orderId?, organisationId?, type, amountMinor, currency, providerRef?, createdAt }

// ---- issues, flags, recalls, outcomes, connect link ----
model SupportIssue      { id, publicId, orderId, consumerId, organisationId, siteId /*copied from the order*/, reason,
                          details, photoKeys String[] /*private S3 keys, S11c*/, status
                          /*OPEN|AWAITING_BUSINESS|AWAITING_ADMIN|RESOLVED*/, proposedRefundMinor?, proposedAt?,
                          businessReply?, businessRepliedAt?, businessAcceptedAt?, resolution?, refundMinor?,
                          resolvedByUserId?, resolvedAt?, businessCaused?, timestamps
                          /* one unresolved issue per order (partial unique) */ }
model ConsumerFlag      { id, consumerId, reason /*NO_SHOWS|ISSUES*/, count, status /*OPEN|REVIEWED*/, note?,
                          reviewedAt?, reviewedByUserId? /*S11c*/, timestamps }
model SaversRecall      { id, publicId, organisationId, batchNumber, productId?, reason, instructions,
                          initiatedBy /*BUSINESS|ADMIN*/, createdByUserId, siteIds Int[], removedListingCount,
                          affectedOrderCount, cancelledOrderCount, createdAt }
model FoodOutcome       { id, module ModuleKey, pathway OutcomePathway, siteId, organisationId,
                          sourceType, sourceId, rootListingId?, units Int, weightKg Decimal(10,3)?,
                          weightBasis /*MEASURED|ESTIMATED|UNKNOWN*/, valueMinor?, recipientOrganisationId? /*S11*/, occurredAt,
                          @@unique([sourceType, sourceId, pathway]) }
model SaversConnectLink { id, saversListingId, foodListingId @unique, units, weightKg, createdByUserId, createdAt }

// ---- integration ----
model OutboxEvent       { id, eventId @unique /*uuid*/, type, aggregateType, aggregateId, payload Json,
                          status /*PENDING|DELIVERED|FAILED|DEAD*/, attempts, nextAttemptAt, lastError?, timestamps
                          @@index([status, nextAttemptAt]) }
model InternalApiKey    { id, keyId @unique, secretHash /*envelope*/, client /*SV1|INDIA_WEB*/, isActive, createdAt }
```

`AuditArea` gains `SAVERS`, `MODULES`, `COMMERCIAL_SETTINGS`. Enums listed above are new.

## 4. Service-to-service security

**Requests (sv1 → svforb, india-web → svforb).** Headers:
`X-Saveful-Key-Id`, `X-Saveful-Timestamp` (unix ms), `X-Saveful-Nonce` (uuid),
`X-Saveful-Signature` = hex(HMAC-SHA256(secret, `${method}\n${pathWithQuery}\n${timestamp}\n${nonce}\n${sha256hex(rawBody)}`)),
and for consumer-scoped calls `X-Saveful-Consumer` (`consumerRef` = `"usr_" + <sv1 user ObjectId>`, used everywhere a
consumer is referenced, incl. events and analytics) + `X-Saveful-Consumer-Name` (first name, URI-encoded).
svforb `InternalHmacGuard`: key active, |now − ts| ≤ 300 s, nonce unused (Redis `SET NX EX 600`),
timing-safe compare. Secrets only from env: `INTERNAL_HMAC_KEYS` = `{ "<keyId>": { "client": "SV1"|"INDIA_WEB",
"secret": "…" } }` with versioned key ids (`SV1_2026A`); rotation = add a second key id for the same client, switch
the caller, remove the old id. `X-Saveful-Key-Id` carries the key id; the guard maps it to the client.
**Never** reachable by a business JWT, and `/internal/*` is excluded from the http-cache interceptor and
from the subscription interceptor (`@SkipSubscriptionCheck`).

**Events (svforb → sv1).** Transactional outbox: the business transaction inserts `OutboxEvent` rows; a
BullMQ worker POSTs batches to sv1 `POST /api/internal/savers/events` signed the same way (sv1 holds the
svforb key). Retry with exponential backoff (1 m → 6 h, 12 attempts) then `DEAD` + alert. sv1 dedupes by
`eventId` (unique index) so delivery is at-least-once, processing exactly-once.

## 5. Payments (Stripe Connect)

- **Account type:** Express connected account per organisation (D3 default). Onboarding via Account Links;
  Stripe needs https return/refresh URLs, so they point at svforb `GET /savers/activation/stripe-return`, which
  302s to the app deep link `savefulbusiness://savers/activation` (scheme added in the app's BA0) or the portal page.
- **Charge model:** *Separate charges and transfers.* PaymentIntent on the **platform** at purchase
  (`transfer_group = order.reference`); on redemption/no-show create a **Transfer** of `businessShare` to the
  connected account with `source_transaction = chargeId` (so it can run before funds settle) and idempotency key
  `payout:{orderId}`. Destination charges are not used because payout must wait for collection.
- **Fees:** read the real fee from the charge's balance transaction (`expand: ['latest_charge.balance_transaction']`)
  on `payment_intent.succeeded`; store on order.
- **Consumer payment UI:** `@stripe/stripe-react-native` custom flow to match C07.1 (not PaymentSheet): `CardField`
  + `confirmPayment(clientSecret)` for cards, `confirmPlatformPayPayment` for Apple Pay / Google Pay, and
  `confirmPayment` with the saved `paymentMethodId` for returning checkout (C07B). 3-D Secure is handled by the SDK.
- **Consumer saved cards:** Stripe Customer per `Consumer` on the platform account (ephemeral key returned for SDK use);
  `setup_future_usage='off_session'` only when the consumer ticks "Save this card for next time" (off by default).
- **Apple Pay / Google Pay:** `PlatformPayButton` + `confirmPlatformPayPayment`; Apple merchant id + domain verification
  are setup tasks (saveful-app milestone A0).
- **Refunds:** `refunds.create` with idempotency key = `Refund.idempotencyKey`; after a transfer, `transfers.createReversal`.
- **Connected payouts:** connected account payout schedule `daily` (fastest standard in AU); payout status via
  `payout.paid`/`payout.failed` Connect webhooks, mapped to transfers through the payout's balance transactions.
- **Webhooks:** new endpoint `POST /api/v1/payments/webhook/stripe` (platform events) and
  `/api/v1/payments/webhook/stripe-connect` (connected-account events), each with its own signing secret, raw-body
  verification and `StripeWebhookEvent` dedupe. Existing `/billing/webhook/stripe` (subscriptions) is untouched.
- **Provider abstraction:** `PaymentProvider` interface (`createPayment`, `refund`, `transfer`, `reverseTransfer`,
  `createConnectedAccount`, `accountLink`, `customerSession`) so another provider can be added per market
  (brief §22).

## 6. Key flows (sequence)

**Purchase:** app → sv1 `POST /savers/checkout` → svforb internal `POST /checkout` (HMAC, consumer header):
lock listing row `FOR UPDATE` → validate (R-ORD-04/06, R-LST) → `quantityReserved += n` → create
`SaversOrder(PENDING_PAYMENT)` + `StockReservation(expiresAt)` → Stripe PaymentIntent → return
`{orderId, clientSecret, ephemeralKey, customerId, expiresAt}` → app confirms with the Stripe SDK (C07.1) → Stripe webhook
`payment_intent.succeeded` → svforb converts reservation (`quantityReserved −= n`, `quantitySold += n`), order
`AWAITING_COLLECTION`, generates code + purchaser authorisation, outbox `savers.order.paid` → sv1 pushes
"Order confirmed", sends receipt email, records expected savings; svforb pushes `SAVERS_NEW_ORDER` to business,
socket `order.created` to site room. Reservation expiry job releases stock if unpaid and cancels the
PaymentIntent.

**Redemption (swipe):** app → sv1 `POST /savers/orders/:id/collect` → svforb internal `POST
/orders/:id/redeem` → atomic update (SPEC R-COL-05) → commit → outbox `savers.order.collected` + payout job
→ socket `order.collected` to site room (B11/B15 live) → sv1 handler: My Kitchen (R-PST-01), savings record,
C11 data. Payout job: Transfer → `Payout(PROCESSING)` → Connect `payout.paid` → `PAID`.

**No-show:** delayed job at `collectionEnd + grace` → conditional update → outbox `savers.order.no_show` → payout
job → sv1 push "No-show"; business notified; B16 prompt.

**Discovery:** app → sv1 `GET /savers/discover?lat&lng&radiusKm&filters` → svforb internal `GET /discover`
(PostGIS `ST_DWithin(location, point, r)` + filters, ordered by `ST_Distance`), returns cards with distance;
sv1 decorates with `isFavourite` from Mongo.

**Nearby notifications:** svforb outbox `savers.listing.published` (lat, lng, categoryKey, foodType, siteId,
orgId, publicId, window) → sv1 notification matcher: consumers with discovery notifications on, a saved
location or consented last-foreground location within their radius (Mongo `2dsphere` `$geoNear`), category
match, inside their allowed times, under daily cap, not already notified for this listing → BullMQ notification
queue → push with deep link `saveful://savers/offer/{publicId}`.

## 7. Real-time
svforb `savers.gateway.ts`: socket.io namespace `/savers`, JWT verified in `handleConnection` (reject otherwise),
joins `site:{siteId}` rooms only for reachable sites. Events: `order.created`, `order.cancelled`,
`order.collected`, `order.no_show`, `listing.updated` (payloads: CONTRACT §J.1). Emits are published on a Redis channel
and every svforb process delivers them to its own sockets (works with one or many processes; the `/listings`
gateway is unchanged). Business app and portal also poll every **15 s** (one value everywhere) while the
Collections screen is open (fallback). Consumer C10 polls sv1 every 5 s while open (lightweight
`GET /savers/orders/:id/status`) and on app foreground.

## 8. Deep links
- Consumer app (scheme `saveful`, app links host `admin.saveful.app`): `/savers` (C02), `/savers/offer/{id}`,
  `/savers/orders/{id}`, `/savers/collect/{token}` (nominee), `/savers/gift/{token}` (gift). Requires new
  `pathPrefix` entries (native build) and saveful-india-web `proxy.ts` + `open-in-app` fallback page + AASA.
- Business app (scheme `savefulbusiness`, added in BA0, needs a native build): `savefulbusiness://savers/activation`
  (Stripe return), `savefulbusiness://savers/orders/{orderId}`, `savefulbusiness://savers/listings/{listingId}`;
  push payload `type` routing in `resolveNotificationTarget` for every `SAVERS_*` type (checked before the legacy
  `includes('collect')` checks).

## 9. Environments and local dev
- svforb local: `docker compose up` → `postgis/postgis:17-3.5` (replaces `postgres:17`, needed for PostGIS
  migrations) + `redis:7` + `stripe/stripe-cli` (optional, forwards webhooks). `.env.test` for e2e
  (`DATABASE_URL=postgresql://postgres:postgres@localhost:5433/svforb_test`).
- sv1 local: add `mongo:7` (replica set for transactions) to docker-compose alongside redis.
- Stripe **test mode** keys for all non-production environments; Connect test accounts.
- Never run migrations or writes against a database the user hasn't confirmed (the `.env` files point at
  production in some repos).

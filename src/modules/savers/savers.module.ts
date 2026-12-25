import { SaversCollectionsController } from './collections/collections.controller';
import { CollectionsService } from './collections/collections.service';
import { RedemptionService } from './collections/redemption.service';
import { CollectionCodeCrypto } from './orders/collection-code.crypto';
import { ConsumerCardsService } from './orders/consumer-cards.service';
import { OrderPaymentService } from './orders/order-payment.service';
import { SAVERS_ORDERS_QUEUE } from './orders/orders.constants';
import { OrdersQueue } from './orders/orders.queue';
import { NoShowService } from './collections/no-show.service';
import { WindowStartingService } from './collections/window-starting.service';
import { PayoutService } from './payouts/payout.service';
import { RefundService } from './refunds/refund.service';
import { BusinessChargesService } from './payouts/business-charges.service';
import { SaversStoreClosureController } from './closure/store-closure.controller';
import { StoreClosureService } from './closure/store-closure.service';
import { DisputeService } from './disputes/dispute.service';
import { ReconciliationService } from './payouts/reconciliation.service';
import { OrderCancellationService } from './orders/order-cancellation.service';
import { InviteService } from './orders/invite.service';
import { ConsumerOrdersService } from './orders/consumer-orders.service';
import { RatingService } from './orders/rating.service';
import { AnonymiseService } from './orders/anonymise.service';
import { SAVERS_PAYOUTS_QUEUE } from './payouts/payouts.constants';
import { PayoutsQueue } from './payouts/payouts.queue';
import { PayoutsWorker } from './payouts/payouts.worker';
import { OrdersWorker } from './orders/orders.worker';
import { CheckoutService } from './checkout/checkout.service';
import { Module } from '@nestjs/common';
import { EnterpriseScopeService } from '../enterprise/services/enterprise-scope.service';
import { MarketplaceCoreModule } from '../marketplace-core/marketplace-core.module';
import { AdminOrgModulesController } from './modules-admin/admin-org-modules.controller';
import { AdminModuleBillingController, ModuleBillingController } from './modules-admin/module-billing.controller';
import { ModuleBillingService } from './modules-admin/module-billing.service';
import { SaversModuleOffHandler } from './listings/savers-module-off.handler';
import { BillingModule } from '../billing/billing.module';
import { ModulePricesService } from './modules-admin/module-prices.service';
import { ModulesCallerPolicy } from './modules-admin/modules-caller';
import { ModulesViewService } from './modules-admin/modules-view.service';
import { SaversModulesController } from './modules-admin/savers-modules.controller';
import { SaversClock } from './savers-clock';
import { S3Module } from '../../uploads/s3/s3.module';
import { SaversIssuesController } from './issues/issues.controller';
import { IssuesService } from './issues/issues.service';
import { SiteAdminScope } from './issues/site-admin-scope';
import { SaversAdminRecallsController, SaversRecallsController } from './recalls/recalls.controller';
import { RecallService } from './recalls/recall.service';
import { ProductAccessPolicy } from './products/product-access';
import { SaversProductsController } from './products/products.controller';
import { ProductsService } from './products/products.service';
import { SaversTaxonomyController } from './products/taxonomy.controller';
import { TaxonomyService } from './products/taxonomy.service';
import { StockService } from './stock/stock.service';
import { PaymentsModule } from '../payments/payments.module';
import { SaversActivationController } from './activation/activation.controller';
import { ActivationService } from './activation/activation.service';
import {
  SaversStripeReturnController,
  StripeReturnRateLimitGuard,
} from './activation/stripe-return.controller';
import { SaversBusinessPaymentMethodController } from './business-payment-method/business-payment-method.controller';
import { BullModule } from '@nestjs/bullmq';
import { OutboxModule } from '../outbox/outbox.module';
import { FoodListingModule } from '../foodlisting/foodlisting.module';
import { OutcomesModule } from '../marketplace-core/outcomes/outcomes.module';
import { RemainingService } from './listings/remaining.service';
import { ListingLifecycleService } from './listings/listing-lifecycle.service';
import { SAVERS_LISTINGS_QUEUE } from './listings/listings.constants';
import { SaversListingsController } from './listings/listings.controller';
import { ListingsQueue } from './listings/listings.queue';
import { ListingsService } from './listings/listings.service';
import { ListingsWorker } from './listings/listings.worker';
import { SaversRecurringRulesController } from './recurring/recurring-rules.controller';
import { BulkListingsService } from './listings/bulk-listings.service';
import { SaversSiteSettingsController } from './site-settings/site-settings.controller';
import { SiteSettingsService } from './site-settings/site-settings.service';
import { NotificationPreferencesService, SaversNotificationPreferencesController } from './notifications/notification-preferences';
import { RecurringRulesService } from './recurring/recurring-rules.service';
import { RecurringGeneratorService } from './recurring/recurring-generator.service';
import { SAVERS_REALTIME } from './realtime/savers-realtime';
import { RedisSaversRealtime } from './realtime/redis-savers-realtime';
import { SaversGateway } from './realtime/savers.gateway';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DiscoveryService } from './discovery/discovery.service';
import { SaversOutboxAdminController } from './admin/outbox-admin.controller';
import { MfcModule } from '../make-food-count/mfc.module';
import { SaversInsightsController } from './insights/insights.controller';
import { AdminBusinessesService } from './admin/admin-businesses.service';
import { AdminMarketsService } from './admin/admin-markets.service';
import { AdminOrdersService } from './admin/admin-orders.service';
import { AdminOverviewService } from './admin/admin-overview.service';
import { SaversAdminController } from './admin/admin-savers.controller';
import { PortalExportsService } from './insights/portal/portal-exports.service';
import { SaversPortalInsightsController } from './insights/portal/portal-insights.controller';
import { PortalInsightsService } from './insights/portal/portal-insights.service';
import { SaversProductImportController } from './products/import/product-import.controller';
import { ProductImportService } from './products/import/product-import.service';
import { SaversStatementsController } from './statements/statements.controller';
import { StatementService } from './statements/statement.service';
import { InsightsQuery } from './insights/insights.query';
import { InsightsScopeService } from './insights/insights-scope';
import { InsightsService } from './insights/insights.service';
import { SaversAnalyticsService } from './insights/analytics.service';

/**
 * Saveful Savers HTTP layer. Every route sits behind SaversEnabledGuard (404 while SAVERS_ENABLED is off).
 * PB3: modules & prices (D06/D07). S3: My Products, taxonomy, StockService. S4: activation (B00), saved business
 * payment method; payments (provider, webhooks) live in PaymentsModule. S5: listings, lifecycle queue
 * (`savers-listings`), outbox writer. S6: discovery (served by InternalApiModule), outbox replay. Later: orders, collections…
 *
 * EnterpriseScopeService is provided here directly (it only needs Prisma) rather than importing
 * EnterpriseModule, which would pull in its queues and controllers.
 */
@Module({
  imports: [
    MarketplaceCoreModule,
    S3Module,
    PaymentsModule,
    OutboxModule,
    // S11: outcome ledger; Donate now creates the Connect listing through FoodListingService (R-CON-01)
    OutcomesModule,
    FoodListingModule,
    // S13 follow-up: the hourly sweep repairs Make Food Count claim events (MfcClaimHookService.sweepCollected).
    MfcModule,
    // S16: module billing reuses the org's Stripe subscription (StripeService, BillingService).
    BillingModule,
    // S8c socket handshake: same secret AuthModule signs tokens with.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
      }),
    }),
    BullModule.registerQueue(
      { name: SAVERS_LISTINGS_QUEUE },
      { name: SAVERS_ORDERS_QUEUE },
      { name: SAVERS_PAYOUTS_QUEUE },
    ),
  ],
  controllers: [
    SaversModulesController,
    AdminOrgModulesController,
    // S16: module billing (opt-in, billing codes, past-due)
    ModuleBillingController,
    AdminModuleBillingController,
    SaversProductsController,
    SaversTaxonomyController,
    SaversActivationController,
    SaversStripeReturnController,
    SaversBusinessPaymentMethodController,
    SaversListingsController,
    SaversRecurringRulesController,
    SaversSiteSettingsController,
    SaversNotificationPreferencesController,
    SaversIssuesController,
    SaversRecallsController,
    SaversAdminRecallsController,
    SaversOutboxAdminController,
    SaversCollectionsController,
    SaversStoreClosureController,
    // S12: B17–B23 insights and payments
    SaversInsightsController,
    SaversPortalInsightsController,
    SaversAdminController,
    SaversProductImportController,
    SaversStatementsController,
  ],
  providers: [
    SaversClock,
    IssuesService,
    RecallService,
    SiteAdminScope,
    EnterpriseScopeService,
    ModulesCallerPolicy,
    ModulesViewService,
    ModulePricesService,
    ModuleBillingService,
    // R-MOD-04: Savers switched off at a site → its listings paused (MODULE_OFF) in the switch transaction.
    SaversModuleOffHandler,
    ProductAccessPolicy,
    ProductsService,
    TaxonomyService,
    StockService,
    ActivationService,
    StripeReturnRateLimitGuard,
    SaversGateway,
    RedisSaversRealtime,
    { provide: SAVERS_REALTIME, useExisting: RedisSaversRealtime },
    ListingsQueue,
    ListingsService,
    RecurringRulesService,
    RecurringGeneratorService,
    BulkListingsService,
    SiteSettingsService,
    NotificationPreferencesService,
    ListingLifecycleService,
    RemainingService,
    ListingsWorker,
    DiscoveryService,
    CheckoutService,
    CollectionCodeCrypto,
    OrderPaymentService,
    OrdersQueue,
    OrdersWorker,
    NoShowService,
    WindowStartingService,
    PayoutsQueue,
    PayoutsWorker,
    PayoutService,
    RefundService,
    OrderCancellationService,
    InviteService,
    ConsumerOrdersService,
    RatingService,
    AnonymiseService,
    BusinessChargesService,
    StoreClosureService,
    DisputeService,
    ReconciliationService,
    ConsumerCardsService,
    RedemptionService,
    CollectionsService,
    InsightsQuery,
    InsightsScopeService,
    InsightsService,
    PortalInsightsService,
    PortalExportsService,
    AdminOverviewService,
    AdminBusinessesService,
    AdminMarketsService,
    AdminOrdersService,
    ProductImportService,
    SaversAnalyticsService,
    StatementService,
  ],
  exports: [
    StockService,
    ListingsService,
    SaversClock,
    DiscoveryService,
    CheckoutService,
    OrderPaymentService,
    OrderCancellationService,
    InviteService,
    ConsumerOrdersService,
    RatingService,
    AnonymiseService,
    RefundService,
    ConsumerCardsService,
    RedemptionService,
    IssuesService,
    InsightsQuery,
    InsightsScopeService,
    SaversAnalyticsService,
    // Sell More reuses the same access rules, products and recalls.
    ProductAccessPolicy,
    ProductsService,
    AdminMarketsService,
    RecallService,
    SiteAdminScope,
    EnterpriseScopeService,
    ActivationService,
  ],
})
export class SaversModule {}

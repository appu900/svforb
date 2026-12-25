import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { EnterpriseScopeService } from '../enterprise/services/enterprise-scope.service';
import { FoodListingModule } from '../foodlisting/foodlisting.module';
import { MarketplaceCoreModule } from '../marketplace-core/marketplace-core.module';
import { OutcomesModule } from '../marketplace-core/outcomes/outcomes.module';
import { PaymentsModule } from '../payments/payments.module';
import { SaversModule } from '../savers/savers.module';
import { SellMoreBusinessHooks } from './access/business-hooks';
import { SellMoreAccessService } from './access/sell-more-access.service';
import { SellMoreAdminBusinessesController } from './admin/admin-businesses.controller';
import { SellMoreAdminBusinessesService } from './admin/admin-businesses.service';
import { SellMoreAdminListingsService } from './admin/admin-listings.service';
import { SellMoreAdminMarketplaceController } from './admin/admin-marketplace.controller';
import { SellMoreAdminOrdersService } from './admin/admin-orders.service';
import { SellMoreAdminOverviewService } from './admin/admin-overview.service';
import { SellMoreBuyingController } from './buying/buying.controller';
import { SellMoreBuyingRules } from './buying/buying-rules.service';
import { SellMoreLive } from './common/live';
import { SellMoreTx } from './common/sell-more-tx';
import { SellMoreDocumentsService } from './documents/documents.service';
import { SellMoreChargesService } from './fees/charges.service';
import { SellMoreAdminChargesController, SellMoreFeesController } from './fees/fees.controller';
import { SellMoreFeesService } from './fees/fees.service';
import { SellMoreInventoryController } from './inventory/inventory.controller';
import { SellMoreLotsService } from './inventory/lots.service';
import { SellMoreHealthService } from './jobs/health.service';
import { SellMoreJobRegistry } from './jobs/job-registry';
import { SELL_MORE_QUEUE, SellMoreQueue } from './jobs/sell-more.queue';
import { SellMoreWorker } from './jobs/sell-more.worker';
import { SellMoreLeftoversController } from './leftovers/leftovers.controller';
import { SellMoreLeftoversService } from './leftovers/leftovers.service';
import { SellMoreListingLifecycle } from './listings/listing-lifecycle.service';
import { SellMoreListingsController } from './listings/listings.controller';
import { SellMoreListingsService } from './listings/listings.service';
import { SellMoreRateLimit } from './common/rate-limit';
import { SellMoreMarketController, SellMoreSavingFlagsController } from './market/market.controller';
import { SellMoreMarketService } from './market/market.service';
import { SellMoreSavedSearchesService } from './market/saved-searches.service';
import { SellMoreSavingFlagsService } from './market/saving-flags.service';
import { SellMoreParties } from './market/party.service';
import { SellMoreThreadsService } from './messages/threads.service';
import { SellMoreNoticeSender } from './notices/notice-sender.service';
import { SellMoreRecipients } from './notices/recipients.service';
import { SellMoreNotices } from './notices/notice.service';
import { SellMoreOffersService } from './offers/offers.service';
import { SellMoreOrderLifecycle } from './orders/order-lifecycle.service';
import { SellMoreOrdersController } from './orders/orders.controller';
import { SellMoreOrdersService } from './orders/orders.service';
import { SellMoreGateway } from './realtime/sell-more.gateway';
import { SellMoreRealtime } from './realtime/sell-more-realtime';
import { SellMoreAdminRecallsController, SellMoreRecallsController } from './recalls/recalls.controller';
import { SellMoreRecallsService } from './recalls/recalls.service';
import { SellMoreAttention } from './reports/attention.service';
import { SellMoreHomeService } from './reports/home.service';
import { SellMoreReportScopes } from './reports/report-scope';
import { SellMoreHomeController, SellMoreReportsController } from './reports/reports.controller';
import { SellMoreReportsQuery } from './reports/reports.query';
import { SellMoreReportsService } from './reports/reports.service';
import { SellMoreAdminSettingsController } from './settings/admin-settings.controller';
import { SellMoreAdminSettingsService } from './settings/admin-settings.service';
import { SellMoreSettingsService } from './settings/sell-more-settings.service';
import { SellMoreSetupController } from './setup/setup.controller';
import { SellMoreSetupService } from './setup/setup.service';

/**
 * Sell More: business-to-business surplus stock (docs/savers/sell-more). Every route sits behind SellMoreEnabledGuard
 * (404 while SELL_MORE_ENABLED is off) and no job runs while it is off.
 * `marketplace-core` and `savers` never import from here; they expose hooks that this module registers with.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: SELL_MORE_QUEUE }),
    MarketplaceCoreModule,
    SaversModule,
    PaymentsModule,
    OutcomesModule,
    FoodListingModule,
    // Socket sign-in: same secret AuthModule signs tokens with
    JwtModule.registerAsync({ imports: [ConfigModule], inject: [ConfigService], useFactory: (config: ConfigService) => ({ secret: config.get<string>('JWT_SECRET') }) }),
  ],
  controllers: [
    // SM1: fees and settings (D09)
    SellMoreAdminSettingsController,
    // SM2: set-up, permissions, approval
    SellMoreSetupController,
    SellMoreAdminBusinessesController,
    // SM3: inventory and private documents
    SellMoreInventoryController,
    // SM4: listings
    SellMoreListingsController,
    // SM5: marketplace
    SellMoreMarketController,
    SellMoreSavingFlagsController,
    // SM6: buying, offers, messages
    SellMoreBuyingController,
    // SM7: orders and delivery
    SellMoreOrdersController,
    // SM8: Saveful's fees
    SellMoreFeesController,
    SellMoreAdminChargesController,
    // SM9: leftovers and recalls
    SellMoreLeftoversController,
    SellMoreRecallsController,
    SellMoreAdminRecallsController,
    // SM11: home, reports, Saveful admin
    SellMoreHomeController,
    SellMoreReportsController,
    SellMoreAdminMarketplaceController,
  ],
  providers: [
    SellMoreTx,
    SellMoreLive,
    SellMoreNotices,
    SellMoreSettingsService,
    SellMoreAdminSettingsService,
    SellMoreAccessService,
    SellMoreBusinessHooks,
    SellMoreSetupService,
    SellMoreAdminBusinessesService,
    SellMoreDocumentsService,
    SellMoreLotsService,
    SellMoreJobRegistry,
    SellMoreQueue,
    SellMoreWorker,
    SellMoreHealthService,
    // Needs only Prisma, so it is provided here as SaversModule does
    EnterpriseScopeService,
    SellMoreParties,
    SellMoreListingLifecycle,
    SellMoreListingsService,
    SellMoreRateLimit,
    SellMoreMarketService,
    SellMoreSavedSearchesService,
    SellMoreSavingFlagsService,
    SellMoreBuyingRules,
    SellMoreOrderLifecycle,
    SellMoreOrdersService,
    SellMoreThreadsService,
    SellMoreOffersService,
    SellMoreChargesService,
    SellMoreFeesService,
    SellMoreLeftoversService,
    SellMoreRecallsService,
    // SM11: one query layer for every figure
    SellMoreReportsQuery,
    SellMoreReportScopes,
    SellMoreAttention,
    SellMoreHomeService,
    SellMoreReportsService,
    SellMoreAdminOrdersService,
    SellMoreAdminListingsService,
    SellMoreAdminOverviewService,
    // SM10: push, email and live updates
    SellMoreRecipients,
    SellMoreNoticeSender,
    SellMoreGateway,
    SellMoreRealtime,
  ],
})
export class SellMoreModule {}

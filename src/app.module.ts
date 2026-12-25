import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './infra/prisma/prisma.module';
import { ConfigModule } from '@nestjs/config';
import { RedisModule } from './infra/redis/redis.module';
import { HttpCacheModule } from './infra/http-cache/http-cache.module';
import { NotificationModule } from './modules/notifications/notification.module';
import { AuthModule } from './modules/auth/auth.module';
import { AccountModule } from './modules/account/account.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { SitesModule } from './modules/sites/sites.module';
import { CharityModule } from './modules/charity/charity.module';
import { ProximityModule } from './modules/psearch/psearch.module';
import { OrganizationModule } from './modules/organisation/organization.module';
import { RedisProxyModule } from './modules/redisProxy/redis.proxy.module';
import { RedisGeoSearchModule } from './modules/redis-geo-search/redis-geo-search.module';
import { FoodListingModule } from './modules/foodlisting/foodlisting.module';
import { GatewayModule } from './gateway/gateway.module';
import { MarketplaceCoreModule } from './modules/marketplace-core/marketplace-core.module';
import { SaversModule } from './modules/savers/savers.module';
import { SellMoreModule } from './modules/sell-more/sell-more.module';
import { InternalApiModule } from './modules/internal-api/internal-api.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { ImpactModule } from './modules/impact/impact.module';
import { FarmerConsumerModule } from './modules/farmer-consumer/farmer-consumer.module';
import { BillingModule } from './modules/billing/billing.module';
import { EnterpriseModule } from './modules/enterprise/enterprise.module';
import { QueueDashboardModule } from './modules/admin/queue-dashboard.module';
import { HealthModule } from './modules/health/health.module';
import { ConnectionsModule } from './modules/connections/connections.module';
import { ConsolidatedModule } from './modules/consolidated/consolidated.module';
import { MfcModule } from './modules/make-food-count/mfc.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    GatewayModule,
    MarketplaceCoreModule,
    SaversModule,
    SellMoreModule,
    InternalApiModule,
    DriversModule,
    ClaimsModule,
    PrismaModule,
    RedisModule,
    HttpCacheModule,
    NotificationModule,
    AuthModule,
    AccountModule,
    SubscriptionsModule,
    SitesModule,
    CharityModule,
    ProximityModule,
    OrganizationModule,
    RedisProxyModule,
    RedisGeoSearchModule,
    FoodListingModule,
    ImpactModule,
    FarmerConsumerModule,
    BillingModule,
    EnterpriseModule,
    QueueDashboardModule,
    ConnectionsModule,
    ConsolidatedModule,
    MfcModule,
    HealthModule
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}




import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { SubscriptionAccessService } from '../subscriptions/services/subscription-access.service';
import { FeeService } from './fees/fee.service';
import { MarketSettingsService } from './markets/market-settings.service';
import { MarketplaceCoreModule } from './marketplace-core.module';
import { VerificationService } from './verification/verification.service';
import { ModuleAccessService } from './modules/module-access.service';
import { ModuleSwitchService } from './modules/module-switch.service';
import { SiteModuleGuard } from './modules/requires-site-module';
import { SiteResolverRegistry } from './modules/site-resolver.registry';

/** Stands in for the real global PrismaModule, RedisModule and SubscriptionsModule. */
@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: RedisService, useValue: {} },
    { provide: SubscriptionAccessService, useValue: {} },
  ],
  exports: [PrismaService, RedisService, SubscriptionAccessService],
})
class FakeInfraModule {}

describe('MarketplaceCoreModule', () => {
  it('resolves its services with only the global Prisma, Redis and Subscriptions modules', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [FakeInfraModule, MarketplaceCoreModule] }).compile();
    expect(moduleRef.get(MarketSettingsService)).toBeInstanceOf(MarketSettingsService);
    expect(moduleRef.get(FeeService)).toBeInstanceOf(FeeService);
    expect(moduleRef.get(VerificationService)).toBeInstanceOf(VerificationService);
    expect(moduleRef.get(ModuleAccessService)).toBeInstanceOf(ModuleAccessService);
    expect(moduleRef.get(ModuleSwitchService)).toBeInstanceOf(ModuleSwitchService);
    expect(moduleRef.get(SiteResolverRegistry)).toBeInstanceOf(SiteResolverRegistry);
    expect(moduleRef.get(SiteModuleGuard)).toBeInstanceOf(SiteModuleGuard);
  });
});

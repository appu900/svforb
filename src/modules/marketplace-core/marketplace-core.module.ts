import { Module } from '@nestjs/common';
import { FeeRuleService } from './fees/fee-rule.service';
import { FeeService } from './fees/fee.service';
import { SellMoreTermsRegistry } from './fees/sell-more-terms.registry';
import { LeftoverHandoffRegistry } from './handoff/leftover-handoff.registry';
import { MarketSettingsService } from './markets/market-settings.service';
import { ABN_LOOKUP_PROVIDER, NoAbnLookupProvider } from './verification/abn-lookup.provider';
import { VerificationService } from './verification/verification.service';
import { NotificationTypesRegistry } from './notifications/notification-types.registry';
import { ModuleAccessService } from './modules/module-access.service';
import { ModuleSwitchService } from './modules/module-switch.service';
import { SiteModuleGuard } from './modules/requires-site-module';
import { SiteResolverRegistry } from './modules/site-resolver.registry';
import { SaversClock } from '../savers/savers-clock';

/**
 * Shared marketplace foundations (brief §35): markets/settings, fee engine, verification (S1),
 * module registry and switches (S2). No routes; Savers modules import this.
 * PrismaModule, RedisModule and SubscriptionsModule are global.
 */
@Module({
  providers: [
    MarketSettingsService,
    FeeService,
    FeeRuleService,
    SellMoreTermsRegistry,
    LeftoverHandoffRegistry,
    NotificationTypesRegistry,
    VerificationService,
    { provide: ABN_LOOKUP_PROVIDER, useClass: NoAbnLookupProvider },
    ModuleAccessService,
    ModuleSwitchService,
    SiteResolverRegistry,
    SiteModuleGuard,
    // S16: switch-off dates and access read "now" from the same overridable clock as Savers.
    SaversClock,
  ],
  exports: [
    MarketSettingsService,
    FeeService,
    FeeRuleService,
    SellMoreTermsRegistry,
    LeftoverHandoffRegistry,
    NotificationTypesRegistry,
    VerificationService,
    ModuleAccessService,
    ModuleSwitchService,
    SiteResolverRegistry,
    SiteModuleGuard,
  ],
})
export class MarketplaceCoreModule {}

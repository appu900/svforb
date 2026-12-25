import { Module } from '@nestjs/common';
import { MarketplaceCoreModule } from '../marketplace-core/marketplace-core.module';
import { SaversModule } from '../savers/savers.module';
import { SellMoreAdminSettingsController } from './settings/admin-settings.controller';
import { SellMoreAdminSettingsService } from './settings/admin-settings.service';
import { SellMoreSettingsService } from './settings/sell-more-settings.service';

/**
 * Sell More: business-to-business surplus stock (docs/savers/sell-more). Every route sits behind SellMoreEnabledGuard
 * (404 while SELL_MORE_ENABLED is off) and no job runs while it is off.
 * `marketplace-core` and `savers` never import from here; they expose hooks that this module registers with.
 */
@Module({
  imports: [MarketplaceCoreModule, SaversModule],
  controllers: [
    // SM1: fees and settings (D09)
    SellMoreAdminSettingsController,
  ],
  providers: [SellMoreSettingsService, SellMoreAdminSettingsService],
})
export class SellMoreModule {}

import { Module } from '@nestjs/common';
import { MarketplaceCoreModule } from '../marketplace-core/marketplace-core.module';
import { PaymentsModule } from '../payments/payments.module';
import { SaversModule } from '../savers/savers.module';
import { SellMoreBusinessHooks } from './access/business-hooks';
import { SellMoreAccessService } from './access/sell-more-access.service';
import { SellMoreAdminBusinessesController } from './admin/admin-businesses.controller';
import { SellMoreAdminBusinessesService } from './admin/admin-businesses.service';
import { SellMoreLive } from './common/live';
import { SellMoreTx } from './common/sell-more-tx';
import { SellMoreDocumentsService } from './documents/documents.service';
import { SellMoreInventoryController } from './inventory/inventory.controller';
import { SellMoreLotsService } from './inventory/lots.service';
import { SellMoreNotices } from './notices/notice.service';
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
  imports: [MarketplaceCoreModule, SaversModule, PaymentsModule],
  controllers: [
    // SM1: fees and settings (D09)
    SellMoreAdminSettingsController,
    // SM2: set-up, permissions, approval
    SellMoreSetupController,
    SellMoreAdminBusinessesController,
    // SM3: inventory and private documents
    SellMoreInventoryController,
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
  ],
})
export class SellMoreModule {}

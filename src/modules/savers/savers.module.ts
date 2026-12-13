import { Module } from '@nestjs/common';
import { EnterpriseScopeService } from '../enterprise/services/enterprise-scope.service';
import { MarketplaceCoreModule } from '../marketplace-core/marketplace-core.module';
import { AdminOrgModulesController } from './modules-admin/admin-org-modules.controller';
import { ModulePricesService } from './modules-admin/module-prices.service';
import { ModulesCallerPolicy } from './modules-admin/modules-caller';
import { ModulesViewService } from './modules-admin/modules-view.service';
import { SaversModulesController } from './modules-admin/savers-modules.controller';
import { SaversClock } from './savers-clock';

/**
 * Saveful Savers HTTP layer. Every route sits behind SaversEnabledGuard (404 while SAVERS_ENABLED is off).
 * PB3: modules & prices (D06/D07). Later milestones add listings, orders, collections…
 *
 * EnterpriseScopeService is provided here directly (it only needs Prisma) rather than importing
 * EnterpriseModule, which would pull in its queues and controllers.
 */
@Module({
  imports: [MarketplaceCoreModule],
  controllers: [SaversModulesController, AdminOrgModulesController],
  providers: [SaversClock, EnterpriseScopeService, ModulesCallerPolicy, ModulesViewService, ModulePricesService],
})
export class SaversModule {}

import { Module } from '@nestjs/common';
import { EnterpriseScopeService } from '../enterprise/services/enterprise-scope.service';
import { MarketplaceCoreModule } from '../marketplace-core/marketplace-core.module';
import { AdminOrgModulesController } from './modules-admin/admin-org-modules.controller';
import { ModulePricesService } from './modules-admin/module-prices.service';
import { ModulesCallerPolicy } from './modules-admin/modules-caller';
import { ModulesViewService } from './modules-admin/modules-view.service';
import { SaversModulesController } from './modules-admin/savers-modules.controller';
import { SaversClock } from './savers-clock';
import { S3Module } from '../../uploads/s3/s3.module';
import { ProductAccessPolicy } from './products/product-access';
import { SaversProductsController } from './products/products.controller';
import { ProductsService } from './products/products.service';
import { SaversTaxonomyController } from './products/taxonomy.controller';
import { TaxonomyService } from './products/taxonomy.service';
import { StockService } from './stock/stock.service';
import { PaymentsModule } from '../payments/payments.module';
import { SaversActivationController } from './activation/activation.controller';
import { ActivationService } from './activation/activation.service';
import { SaversStripeReturnController, StripeReturnRateLimitGuard } from './activation/stripe-return.controller';
import { SaversBusinessPaymentMethodController } from './business-payment-method/business-payment-method.controller';

/**
 * Saveful Savers HTTP layer. Every route sits behind SaversEnabledGuard (404 while SAVERS_ENABLED is off).
 * PB3: modules & prices (D06/D07). S3: My Products, taxonomy, StockService. S4: activation (B00), saved business
 * payment method; payments (provider, webhooks) live in PaymentsModule. Later: listings, orders, collections…
 *
 * EnterpriseScopeService is provided here directly (it only needs Prisma) rather than importing
 * EnterpriseModule, which would pull in its queues and controllers.
 */
@Module({
  imports: [MarketplaceCoreModule, S3Module, PaymentsModule],
  controllers: [
    SaversModulesController,
    AdminOrgModulesController,
    SaversProductsController,
    SaversTaxonomyController,
    SaversActivationController,
    SaversStripeReturnController,
    SaversBusinessPaymentMethodController,
  ],
  providers: [
    SaversClock,
    EnterpriseScopeService,
    ModulesCallerPolicy,
    ModulesViewService,
    ModulePricesService,
    ProductAccessPolicy,
    ProductsService,
    TaxonomyService,
    StockService,
    ActivationService,
    StripeReturnRateLimitGuard,
  ],
  exports: [StockService],
})
export class SaversModule {}

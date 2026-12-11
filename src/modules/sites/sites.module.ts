import { Module } from '@nestjs/common';
import { AdminEnterpriseSitesController } from './admin-enterprise-sites.controller';
import { AdminSitesController } from './admin-sites.controller';
import { SitesController } from './sites.controller';
import { SitesService } from './service/sites.service';
import { EnterpriseAuditService } from '../enterprise/services/enterprise-audit.service';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { NotificationModule } from '../notifications/notification.module';
import { ProximityModule } from '../psearch/psearch.module';

@Module({
  imports: [AuthModule, NotificationModule, ProximityModule, BillingModule],
  controllers: [SitesController, AdminEnterpriseSitesController, AdminSitesController],
  // EnterpriseAuditService only needs Prisma; provided here to avoid a circular module import.
  providers: [SitesService, EnterpriseAuditService],
  exports: [SitesService],
})
export class SitesModule {}

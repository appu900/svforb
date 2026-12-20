import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { FoodListingModule } from '../foodlisting/foodlisting.module';
import { EnterpriseAuditService } from '../enterprise/services/enterprise-audit.service';
import { AccountController } from './account.controller';
import { AccountDeletionService } from './account-deletion.service';

@Module({
  imports: [BillingModule, FoodListingModule],
  controllers: [AccountController],
  // EnterpriseAuditService only needs Prisma; provided here to avoid a circular module import.
  providers: [AccountDeletionService, EnterpriseAuditService],
})
export class AccountModule {}

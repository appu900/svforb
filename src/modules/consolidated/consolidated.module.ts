import { BullModule } from '@nestjs/bullmq';
import { RedisGeoSearchModule } from '../redis-geo-search/redis-geo-search.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EnterpriseModule } from '../enterprise/enterprise.module';
import { FoodListingModule } from '../foodlisting/foodlisting.module';
import { NotificationModule } from '../notifications/notification.module';
import { ConsolidatedEnabledGuard } from './consolidated-enabled.guard';
import { ConsolidatedAccessController } from './controllers/consolidated-access.controller';
import { ConsolidatedCharityController } from './controllers/consolidated-charity.controller';
import { ConsolidatedCollectionsController } from './controllers/consolidated-collections.controller';
import { ConsolidatedContributionsController } from './controllers/consolidated-contributions.controller';
import { ConsolidatedGroupsController } from './controllers/consolidated-groups.controller';
import { ConsolidatedReportsController } from './controllers/consolidated-reports.controller';
import { ConsolidatedViewsController } from './controllers/consolidated-views.controller';
import { ConsolidatedInvitationsController } from './controllers/consolidated-invitations.controller';
import { CONSOLIDATED_QUEUE, ConsolidatedQueueService } from './queues/consolidated.queue.service';
import { ConsolidatedAccessService } from './services/consolidated-access.service';
import { ConsolidatedAuditService } from './services/consolidated-audit.service';
import { ConsolidatedCollectionService } from './services/consolidated-collection.service';
import { ConsolidatedCompletionService } from './services/consolidated-completion.service';
import { ConsolidatedContributionService } from './services/consolidated-contribution.service';
import { ConsolidatedGroupService } from './services/consolidated-group.service';
import { ConsolidatedNotifierService } from './services/consolidated-notifier.service';
import { ConsolidatedPublishService } from './services/consolidated-publish.service';
import { ConsolidatedReceiptService } from './services/consolidated-receipt.service';
import { ConsolidatedReportService } from './services/consolidated-report.service';
import { ConsolidatedScheduleService } from './services/consolidated-schedule.service';
import { ConsolidatedViewService } from './services/consolidated-view.service';
import { ConsolidatedEligibilityService } from './services/consolidated-eligibility';
import { ConsolidatedPreferredService } from './services/consolidated-preferred.service';
import { ConsolidatedCharityOptionsService } from './services/consolidated-charity-options.service';
import { ConsolidatedChilledFoodService } from './services/consolidated-chilled-food.service';
import { ConsolidatedCharityInvitationService } from './services/consolidated-charity-invitation.service';
import { ConsolidatedExclusiveService } from './services/consolidated-exclusive.service';
import { ConsolidatedWorker } from './workers/consolidated.worker';

/**
 * Consolidated Collections — several sites in one venue contribute to a shared
 * collection point, the charity sees and claims one listing, and every site
 * keeps its own traceable record. See docs/consolidated-collections/SPEC.md.
 */
import { S3Module } from '../../uploads/s3/s3.module';
import { CharityCacheManager } from '../charity/cache/charity.cache.manager';
@Module({
  imports: [
    AuthModule,
    NotificationModule,
    // For the Enterprise classification snapshot a contribution listing carries.
    EnterpriseModule,
    // For createListingRecord — a contribution is an ordinary listing, written
    // through the same code path so the two can never drift apart.
    FoodListingModule,
    // Nearby charities, for the heads-up before a collection is published.
    RedisGeoSearchModule,
    // Photos on a charity's problem report.
    S3Module,
    BullModule.registerQueue({ name: CONSOLIDATED_QUEUE }),
  ],
  controllers: [
    ConsolidatedAccessController,
    ConsolidatedGroupsController,
    ConsolidatedCollectionsController,
    ConsolidatedContributionsController,
    ConsolidatedCharityController,
    ConsolidatedReportsController,
    ConsolidatedViewsController,
    ConsolidatedInvitationsController,
  ],
  providers: [
    ConsolidatedEnabledGuard,
    ConsolidatedAccessService,
    ConsolidatedAuditService,
    ConsolidatedGroupService,
    ConsolidatedScheduleService,
    ConsolidatedCollectionService,
    ConsolidatedContributionService,
    ConsolidatedReceiptService,
    ConsolidatedPublishService,
    ConsolidatedCompletionService,
    ConsolidatedNotifierService,
    ConsolidatedReportService,
    ConsolidatedViewService,
    ConsolidatedQueueService,
    ConsolidatedWorker,
    // Preferred charities (docs/preferred-charities/SPEC.md).
    ConsolidatedEligibilityService,
    ConsolidatedPreferredService,
    ConsolidatedCharityOptionsService,
    ConsolidatedChilledFoodService,
    ConsolidatedCharityInvitationService,
    ConsolidatedExclusiveService,
    // X9: clears the charity's cached site list after a chilled-food answer.
    CharityCacheManager,
  ],
  exports: [ConsolidatedAccessService],
})
export class ConsolidatedModule {}

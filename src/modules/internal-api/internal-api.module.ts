import { InternalOrdersController } from './internal-orders.controller';
import { InternalCheckoutController } from './internal-checkout.controller';
import { InternalInvitesController } from './internal-invites.controller';
import { InternalConsumerOrdersController } from './internal-consumer-orders.controller';
import { InternalIssuesController } from './internal-issues.controller';
import { InternalAnalyticsController } from './internal-analytics.controller';
import { Module } from '@nestjs/common';
import { SaversModule } from '../savers/savers.module';
import { ConsumerContextService } from './consumer-context.service';
import { InternalHmacGuard } from './hmac.guard';
import { InternalSaversController } from './internal-savers.controller';

/**
 * `/internal/*` for sv1 and saveful-india-web (ARCHITECTURE §2, §4). S6: HMAC guard, consumer context, discovery.
 * S7+ add checkout and orders here (S10a: invites; S10b: My Orders, ratings, anonymise; S11c: issues); S13 adds `/internal/analytics/savers/*` (INDIA_WEB).
 */
@Module({
  imports: [SaversModule],
  controllers: [InternalSaversController, InternalCheckoutController, InternalOrdersController, InternalInvitesController, InternalConsumerOrdersController, InternalIssuesController, InternalAnalyticsController],
  providers: [ConsumerContextService, InternalHmacGuard],
  exports: [ConsumerContextService],
})
export class InternalApiModule {}

import { Module } from '@nestjs/common';
import { DonationOutcomeService } from './donation-outcome.service';
import { OutcomeInsightsQuery } from './outcome-insights.query';
import { OutcomeService } from './outcome.service';

/**
 * The food outcome ledger (S11, foundation #6). Only needs Prisma (global), so the Connect claims module can use the
 * donation hook without importing Savers.
 */
@Module({
  providers: [OutcomeService, DonationOutcomeService, OutcomeInsightsQuery],
  exports: [OutcomeService, DonationOutcomeService, OutcomeInsightsQuery],
})
export class OutcomesModule {}

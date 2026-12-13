import { Module } from '@nestjs/common';
import { DonationOutcomeService } from './donation-outcome.service';
import { OutcomeService } from './outcome.service';

/**
 * The food outcome ledger (S11, foundation #6). Only needs Prisma (global), so the Connect claims module can use the
 * donation hook without importing Savers.
 */
@Module({
  providers: [OutcomeService, DonationOutcomeService],
  exports: [OutcomeService, DonationOutcomeService],
})
export class OutcomesModule {}

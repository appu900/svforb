import { Injectable, Logger } from '@nestjs/common';
import { BusinessPaymentMethodService } from '../business-payment-method.service';
import { SAVERS_BUSINESS_PM_PURPOSE } from '../payments.constants';
import { PayoutAccountsService } from '../payout-accounts.service';
import { StripeEventJob } from './payments-queue';

interface AccountObject {
  id?: string;
}

interface SetupIntentObject {
  customer?: string | { id: string } | null;
  payment_method?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
}

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === 'string' ? v : (v?.id ?? null));

/**
 * Handles one queued Stripe event. Handlers are idempotent (they re-read the provider or compare state), so a retry
 * after a partial failure is safe. Event types not listed are acknowledged and ignored.
 */
@Injectable()
export class PaymentsEventProcessor {
  private readonly logger = new Logger(PaymentsEventProcessor.name);

  constructor(
    private readonly payoutAccounts: PayoutAccountsService,
    private readonly businessPaymentMethods: BusinessPaymentMethodService,
  ) {}

  async process(job: StripeEventJob): Promise<void> {
    const { source, event } = job;
    if (source === 'CONNECT' && event.type === 'account.updated') {
      const accountId = event.account ?? (event.data.object as AccountObject).id;
      if (accountId) await this.payoutAccounts.refresh(accountId);
      return;
    }
    if (source === 'PLATFORM' && event.type === 'setup_intent.succeeded') {
      const intent = event.data.object as SetupIntentObject;
      const orgId = Number(intent.metadata?.organisationId);
      const customerId = idOf(intent.customer);
      const paymentMethodId = idOf(intent.payment_method);
      if (intent.metadata?.purpose !== SAVERS_BUSINESS_PM_PURPOSE || !Number.isInteger(orgId) || !customerId || !paymentMethodId) {
        return;
      }
      await this.businessPaymentMethods.recordSetupSucceeded(orgId, customerId, paymentMethodId);
      return;
    }
    this.logger.debug(`Ignored ${source} event ${event.type}`);
  }
}

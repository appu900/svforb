import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PushSaversBusinessNotifier, SAVERS_BUSINESS_NOTIFIER } from '../savers/notifications/savers-business-notifier';
import { SaversClock } from '../savers/savers-clock';
import { BusinessPaymentMethodService } from './business-payment-method.service';
import { FakePaymentProvider } from './fake-payment.provider';
import { PAYMENT_PROVIDER, PaymentProvider } from './payment-provider.interface';
import { PAYMENTS_QUEUE } from './payments.constants';
import { PayoutAccountsService } from './payout-accounts.service';
import { StripeConnectProvider } from './stripe/stripe-connect.provider';
import { PaymentEventsHub } from './webhooks/payment-events.hub';
import { PaymentsEventProcessor } from './webhooks/payments-event.processor';
import { PaymentsQueue } from './webhooks/payments-queue';
import { PaymentsWebhookController } from './webhooks/payments-webhook.controller';
import { PaymentsWebhookService } from './webhooks/payments-webhook.service';
import { PaymentsWorker } from './webhooks/payments.worker';
import { StripeWebhookVerifier } from './webhooks/stripe-webhook-verifier';

/**
 * PAYMENTS_PROVIDER: `stripe` (default) or `fake`. `fake` is refused when NODE_ENV=production, so a misconfigured
 * deploy fails at boot rather than pretending to take money.
 */
export function paymentProviderFactory(config: ConfigService): PaymentProvider {
  const choice = (config.get<string>('PAYMENTS_PROVIDER') ?? 'stripe').trim().toLowerCase();
  if (choice === 'fake') {
    if (config.get<string>('NODE_ENV') === 'production') {
      throw new Error('PAYMENTS_PROVIDER=fake is not allowed in production');
    }
    return new FakePaymentProvider();
  }
  if (choice === 'stripe') return new StripeConnectProvider(config);
  throw new Error(`Unknown PAYMENTS_PROVIDER "${choice}" (expected stripe | fake)`);
}

/**
 * Payments for Savers (ARCHITECTURE §2 `payments/`): provider abstraction, Stripe webhooks → `payments` queue,
 * connected payout accounts and the saved business payment method. PrismaModule, the BullMQ root and
 * NotificationService are global.
 */
@Module({
  imports: [BullModule.registerQueue({ name: PAYMENTS_QUEUE })],
  controllers: [PaymentsWebhookController],
  providers: [
    { provide: PAYMENT_PROVIDER, useFactory: paymentProviderFactory, inject: [ConfigService] },
    { provide: SAVERS_BUSINESS_NOTIFIER, useClass: PushSaversBusinessNotifier },
    SaversClock,
    StripeWebhookVerifier,
    PaymentsQueue,
    PaymentsWebhookService,
    PaymentsEventProcessor,
    PaymentEventsHub,
    PaymentsWorker,
    PayoutAccountsService,
    BusinessPaymentMethodService,
  ],
  exports: [PAYMENT_PROVIDER, SAVERS_BUSINESS_NOTIFIER, PayoutAccountsService, BusinessPaymentMethodService, PaymentEventsHub],
})
export class PaymentsModule {}

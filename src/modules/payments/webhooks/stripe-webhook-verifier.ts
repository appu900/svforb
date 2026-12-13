import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StripeWebhookSource } from '@prisma/client';
// No esModuleInterop: a default import of stripe is undefined at runtime (see billing/services/stripe.service.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');

const SECRET_ENV: Record<Exclude<StripeWebhookSource, 'BILLING'>, string> = {
  PLATFORM: 'STRIPE_PAYMENTS_WEBHOOK_SECRET',
  CONNECT: 'STRIPE_CONNECT_WEBHOOK_SECRET',
};

/**
 * Verifies Stripe's signature over the raw body, with the endpoint's own signing secret. Signature checking is
 * offline (no API key needed), so it is the same whichever PAYMENTS_PROVIDER is active.
 */
@Injectable()
export class StripeWebhookVerifier {
  private readonly logger = new Logger(StripeWebhookVerifier.name);
  // Only `webhooks` is used; the key is never sent anywhere.
  private readonly stripe = new Stripe('sk_signature_check_only');

  constructor(private readonly config: ConfigService) {}

  verify(source: 'PLATFORM' | 'CONNECT', rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event {
    const secret = this.config.get<string>(SECRET_ENV[source]);
    if (!secret) throw new ServiceUnavailableException(`${SECRET_ENV[source]} is not configured`);
    if (!signature) throw new BadRequestException('Missing stripe-signature header');
    if (!rawBody) throw new BadRequestException('Raw request body unavailable');
    try {
      return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Rejected ${source} Stripe webhook: ${message}`);
      throw new BadRequestException('Webhook signature verification failed');
    }
  }
}

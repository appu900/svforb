import { Controller, Headers, HttpCode, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request } from 'express';
import { InvalidatesCache } from '../../../infra/http-cache/http-cache.decorators';
import { SkipSubscriptionCheck } from '../../subscriptions/decorators/skip-subscription-check.decorator';
import { PaymentsWebhookService } from './payments-webhook.service';
import { StripeWebhookVerifier } from './stripe-webhook-verifier';

/**
 * Stripe webhooks for Savers payments (ARCHITECTURE §5). Unauthenticated by design: the signature over the raw body
 * (rawBody: true in main.ts), checked with each endpoint's own secret, is the proof. 400 on a bad signature, before
 * anything is stored. The billing webhook (/billing/webhook/stripe) is separate and unchanged.
 */
@ApiExcludeController()
@Controller('payments/webhook')
@SkipSubscriptionCheck()
@InvalidatesCache('savers')
export class PaymentsWebhookController {
  constructor(
    private readonly verifier: StripeWebhookVerifier,
    private readonly webhooks: PaymentsWebhookService,
  ) {}

  /** Platform events (STRIPE_PAYMENTS_WEBHOOK_SECRET): payment intents, setup intents, refunds… */
  @Post('stripe')
  @HttpCode(200)
  platform(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.webhooks.receive('PLATFORM', this.verifier.verify('PLATFORM', req.rawBody, signature));
  }

  /** Connected-account events (STRIPE_CONNECT_WEBHOOK_SECRET): account.updated, payouts… */
  @Post('stripe-connect')
  @HttpCode(200)
  connect(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.webhooks.receive('CONNECT', this.verifier.verify('CONNECT', req.rawBody, signature));
  }
}

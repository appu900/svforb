import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingCycle,
  BillingModel,
  OrgRole,
  Region,
  SubscriptionPlan,
  SubscriptionStatus,
} from '@prisma/client';
import Stripe = require('stripe');
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import {
  BILLING_ERROR,
  LIVE_STATUSES,
  requiresBilling,
} from '../../subscriptions/subscription.constants';
import {
  ChangePlanDto,
  CreateCheckoutSessionDto,
  EnterpriseEnquiryDto,
  StartTrialDto,
} from '../dto/billing.dto';
import { ChangeKind, PlanChange, resolvePlanChange } from '../plan-change.rules';
import { currencyForRegion, STRIPE_CURRENCY_INR, StripeService } from './stripe.service';

/**
 * Billing period moved off Subscription and onto its items in recent Stripe API
 * versions. Read the item first, fall back to the root so either shape works.
 */
function readItemPeriodEnd(sub: Stripe.Subscription): Date | null {
  const item = sub.items?.data?.[0] as unknown as
    | { current_period_end?: number }
    | undefined;
  const legacy = sub as unknown as { current_period_end?: number };
  const seconds = item?.current_period_end ?? legacy.current_period_end;
  return seconds ? new Date(seconds * 1000) : null;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
    private readonly config: ConfigService,
  ) {}

  // ─── Free trial (no card required up front) ────────────────────────────────

  /**
   * Starts the plan's free trial through Stripe Checkout without collecting a card.
   * Card details are collected later when the trial ends / when they subscribe.
   *
   * `freeTrialUsedAt` is stamped by the webhook rather than here, so abandoning
   * the Checkout page does not burn the org's one trial.
   */
  async startFreeTrial(caller: Jwtpayload, dto: StartTrialDto) {
    const org = await this.assertBillableOrgAdmin(caller);
    this.assertPlanBilling(org);

    if (org.freeTrialUsedAt) {
      throw new ConflictException(
        'Your organisation has already used its free trial. Please choose a paid plan.',
      );
    }

    const plan = await this.assertPurchasablePlan(dto.planId, caller);

    // Make Food Count is sold without a trial; the client falls back to checkout.
    if (plan.trialDays <= 0) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        error: BILLING_ERROR.TRIAL_NOT_OFFERED,
        message: `${plan.displayName} is not offered as a free trial. Start a subscription instead.`,
      });
    }

    await this.assertNoLiveSubscription(org.id);

    const session = await this.buildCheckoutSession({
      caller,
      org,
      plan,
      billingCycle: dto.billingCycle ?? BillingCycle.MONTHLY,
      trialDays: plan.trialDays,
    });

    return {
      ...session,
      trialDays: plan.trialDays,
      message:
        `Your free trial lasts ${plan.trialDays} days — no card needed to start. ` +
        'Add a payment method before the trial ends to keep your plan active.',
    };
  }

  // ─── Paid checkout (Stripe hosted redirect) ────────────────────────────────

  async createCheckoutSession(caller: Jwtpayload, dto: CreateCheckoutSessionDto) {
    const org = await this.assertBillableOrgAdmin(caller);
    this.assertPlanBilling(org);
    const plan = await this.assertPurchasablePlan(dto.planId, caller);

    // Without this an org with a live plan would end up with a second Stripe
    // subscription billing alongside the first.
    await this.assertNoLiveSubscription(org.id);

    return this.buildCheckoutSession({
      caller,
      org,
      plan,
      billingCycle: dto.billingCycle,
    });
  }

  private async buildCheckoutSession(params: {
    caller: Jwtpayload;
    org: { id: number; name: string; region: Region | null };
    plan: SubscriptionPlan;
    billingCycle: BillingCycle;
    trialDays?: number;
  }) {
    const { caller, org, plan, billingCycle, trialDays } = params;

    const subscription = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: org.id },
    });

    const owner = await this.prisma.user.findUnique({
      where: { id: caller.sub },
      select: { email: true },
    });

    const customerId = await this.stripeService.ensureCustomer({
      existingCustomerId: subscription?.stripeCustomerId,
      orgId: org.id,
      orgName: org.name,
      email: owner?.email ?? caller.email,
    });

    const quantity = await this.resolveQuantity(org.id, plan);
    const priceData = await this.buildRecurringPriceData(plan, org.region, billingCycle);
    const appUrl = this.websiteOrigin();

    const metadata = {
      orgId: String(org.id),
      planId: String(plan.id),
      billingCycle,
      isTrial: trialDays ? 'true' : 'false',
    };

    const session = await this.stripeService.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: String(org.id),
      line_items: [{ quantity, price_data: priceData }],
      success_url: `${appUrl}/business/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/business/billing/cancelled`,
      allow_promotion_codes: true,
      // Trials start without a card; paid checkout still requires one.
      payment_method_collection: trialDays ? 'if_required' : 'always',
      subscription_data: {
        ...(trialDays ? { trial_period_days: trialDays } : {}),
        metadata,
      },
      metadata,
    });

    this.logger.log(
      `Checkout session ${session.id} created: org=${org.id} plan=${plan.name} ` +
        `cycle=${billingCycle} qty=${quantity} currency=${priceData.currency} ` +
        `trialDays=${trialDays ?? 0}`,
    );

    return {
      checkoutUrl: session.url,
      sessionId: session.id,
      currency: priceData.currency.toUpperCase(),
    };
  }

  // ─── Plan switching ────────────────────────────────────────────────────────

  /**
   * Upgrades apply immediately and are prorated — Stripe credits the unused
   * remainder of the old plan, charges the new one in full, and restarts the
   * billing cycle today. Downgrades are deferred to the period end via a
   * Subscription Schedule, so the org keeps what it already paid for.
   */
  async changePlan(caller: Jwtpayload, dto: ChangePlanDto) {
    const org = await this.assertBillableOrgAdmin(caller);
    this.assertPlanBilling(org);
    const sub = await this.requireStripeSubscription(org.id);
    const newPlan = await this.assertPurchasablePlan(dto.planId, caller);

    const targetCycle = dto.billingCycle ?? sub.billingCycle;
    const change = this.resolveDirection(
      sub.plan,
      newPlan,
      sub.billingCycle,
      targetCycle,
      org.region,
    );

    if (!change) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: BILLING_ERROR.ALREADY_ON_PLAN,
        message: `You are already on ${newPlan.displayName} billed ${targetCycle.toLowerCase()}.`,
      });
    }

    const quantity = await this.resolveQuantity(org.id, newPlan);
    const priceData = await this.buildRecurringPriceData(newPlan, org.region, targetCycle);

    // Any decision supersedes a downgrade the org scheduled earlier.
    await this.releaseSchedule(sub.organisationId, sub.stripeScheduleId);

    const result =
      change.direction === 'UPGRADE'
        ? await this.applyImmediateChange(sub, newPlan, targetCycle, priceData, quantity, change.kind)
        : await this.scheduleChangeAtPeriodEnd(
            sub,
            newPlan,
            targetCycle,
            priceData,
            quantity,
            change.kind,
          );
    return { ...result, changeType: change.kind };
  }

  /** What the org would be charged today if it confirmed the change. */
  async previewPlanChange(caller: Jwtpayload, dto: ChangePlanDto) {
    const org = await this.assertBillableOrgAdmin(caller);
    this.assertPlanBilling(org);
    const sub = await this.requireStripeSubscription(org.id);
    const newPlan = await this.assertPurchasablePlan(dto.planId, caller);

    const targetCycle = dto.billingCycle ?? sub.billingCycle;
    const change = this.resolveDirection(
      sub.plan,
      newPlan,
      sub.billingCycle,
      targetCycle,
      org.region,
    );

    if (!change) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: BILLING_ERROR.ALREADY_ON_PLAN,
        message: `You are already on ${newPlan.displayName} billed ${targetCycle.toLowerCase()}.`,
      });
    }

    const quantity = await this.resolveQuantity(org.id, newPlan);
    const priceData = await this.buildRecurringPriceData(newPlan, org.region, targetCycle);
    const recurringAmount = ((priceData.unit_amount ?? 0) * quantity) / 100;
    const currency = priceData.currency.toUpperCase();

    // A downgrade or switch bills nothing now — the whole point is that it waits.
    if (change.direction === 'DOWNGRADE') {
      return {
        direction: change.direction,
        changeType: change.kind,
        currency,
        amountDueToday: 0,
        recurringAmount,
        effectiveAt: sub.currentPeriodEnd,
        nextBillingDate: sub.currentPeriodEnd,
        planDisplayName: newPlan.displayName,
        billingCycle: targetCycle,
      };
    }

    // Same price (Make Food Count ↔ Saveful Connect): swaps today, nothing to
    // bill, and the renewal date stays.
    if (change.kind === 'SWITCH') {
      return {
        direction: change.direction,
        changeType: change.kind,
        currency,
        amountDueToday: 0,
        recurringAmount,
        effectiveAt: new Date(),
        nextBillingDate: sub.currentPeriodEnd,
        planDisplayName: newPlan.displayName,
        billingCycle: targetCycle,
        requiresPaymentMethod: false,
        endsTrialEarly: false,
      };
    }

    const stripeSub = await this.stripeService.stripe.subscriptions.retrieve(
      sub.stripeSubscriptionId,
    );
    const itemId = stripeSub.items?.data?.[0]?.id;
    if (!itemId) {
      throw new BadRequestException('Your subscription has no billable item.');
    }

    // Same timing rules as applyImmediateChange: ending a trial already
    // anchors the first paid period to today, so billing_cycle_anchor would
    // conflict with the still-open trial_end.
    const isTrialing = stripeSub.status === 'trialing';
    const sameCycle = targetCycle === sub.billingCycle;

    // Moving to another plan that has a trial (Saveful Connect → Complete)
    // keeps the trial running, so nothing is billed and no card is needed.
    if (isTrialing && newPlan.trialDays > 0) {
      const trialEnd = stripeSub.trial_end ? new Date(stripeSub.trial_end * 1000) : null;
      return {
        direction: change.direction,
        changeType: change.kind,
        currency,
        amountDueToday: 0,
        recurringAmount,
        effectiveAt: new Date(),
        nextBillingDate: trialEnd,
        planDisplayName: newPlan.displayName,
        billingCycle: targetCycle,
        requiresPaymentMethod: false,
        endsTrialEarly: false,
      };
    }

    // Ending a trial bills immediately, and the trial was started without a
    // card. Say so here rather than quoting a price the customer cannot pay —
    // otherwise the client renders a confirm button that is certain to fail.
    const needsCard = isTrialing && !(await this.hasPaymentMethod(stripeSub));

    const subscriptionDetails: Stripe.InvoiceCreatePreviewParams.SubscriptionDetails =
      isTrialing
        ? {
            items: [{ id: itemId, price_data: priceData, quantity }],
            trial_end: 'now',
            proration_behavior: 'none',
          }
        : sameCycle
          ? {
              // Only the difference for the rest of this period; renewal date unchanged.
              items: [{ id: itemId, price_data: priceData, quantity }],
              proration_behavior: 'always_invoice',
            }
          : {
              // A new billing interval starts a new period today (Stripe requires it).
              items: [{ id: itemId, price_data: priceData, quantity }],
              billing_cycle_anchor: 'now',
              proration_behavior: 'create_prorations',
            };

    let preview: Stripe.Invoice;
    try {
      preview = await this.stripeService.stripe.invoices.createPreview({
        customer: sub.stripeCustomerId ?? undefined,
        subscription: sub.stripeSubscriptionId,
        subscription_details: subscriptionDetails,
      });
    } catch (err) {
      this.throwFriendlyStripeError(err, 'Could not preview this plan change.');
    }

    return {
      direction: change.direction,
      changeType: change.kind,
      currency: (preview.currency ?? priceData.currency).toUpperCase(),
      amountDueToday: (preview.amount_due ?? 0) / 100,
      recurringAmount,
      effectiveAt: new Date(),
      // Same cycle keeps the renewal date; a new interval starts its period today.
      nextBillingDate:
        sameCycle && !isTrialing
          ? sub.currentPeriodEnd
          : preview.period_end
            ? new Date(preview.period_end * 1000)
            : null,
      planDisplayName: newPlan.displayName,
      billingCycle: targetCycle,
      /** True when the org must add a card before this change can be confirmed. */
      requiresPaymentMethod: needsCard,
      endsTrialEarly: isTrialing,
    };
  }


  /**
   * Whether Stripe has something it can actually charge.
   *
   * The free trial is deliberately started without a card
   * (`payment_method_collection: 'if_required'`), so a trialing org routinely
   * has none. Ending that trial to bill them immediately fails at Stripe with
   * `resource_missing` — this lets the caller say so before the customer is
   * shown a price and a confirm button.
   */
  private async hasPaymentMethod(sub: Stripe.Subscription): Promise<boolean> {
    if (sub.default_payment_method) return true;

    const customerId =
      typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
    if (!customerId) return false;

    try {
      const customer = await this.stripeService.stripe.customers.retrieve(customerId);
      if (customer.deleted) return false;
      if (customer.invoice_settings?.default_payment_method) return true;
      if (customer.default_source) return true;

      const methods = await this.stripeService.stripe.paymentMethods.list({
        customer: customerId,
        limit: 1,
      });
      return methods.data.length > 0;
    } catch (err) {
      // Never block an upgrade because the lookup itself failed — let the
      // update attempt proceed and surface Stripe's own answer.
      this.logger.warn(
        `Could not read payment methods for ${customerId}: ${(err as Error).message}`,
      );
      return true;
    }
  }

  /** Sent when a trial upgrade needs a card first. */
  private paymentMethodRequired(): never {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      error: BILLING_ERROR.PAYMENT_METHOD_REQUIRED,
      message:
        'Add a payment method to upgrade. Your free trial started without one, ' +
        'so there is no card to charge yet.',
      action: 'OPEN_BILLING_PORTAL',
    });
  }

  /** Drops a scheduled downgrade so the org stays on its current plan. */
  async cancelPendingPlanChange(caller: Jwtpayload) {
    const org = await this.assertBillableOrgAdmin(caller);
    this.assertPlanBilling(org);

    const sub = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: org.id },
      include: { plan: true },
    });
    if (!sub?.pendingPlanId) {
      throw new NotFoundException('There is no scheduled plan change to cancel.');
    }

    await this.releaseSchedule(sub.organisationId, sub.stripeScheduleId);

    return {
      message: `Your plan change was cancelled. You stay on ${sub.plan.displayName}.`,
    };
  }

  /**
   * Applies a change now. Three cases, so nobody pays twice for the same days:
   * - SWITCH (same price, e.g. Make Food Count ↔ Saveful Connect): swap the
   *   price, nothing billed, renewal date unchanged
   * - upgrade on the same cycle: bill only the prorated difference for the rest
   *   of this period, renewal date unchanged
   * - new billing interval (monthly → yearly): a new period starts today, with
   *   credit for the unused part of the old one
   * Trials: a trialled target keeps the trial; otherwise the trial ends now.
   */
  private async applyImmediateChange(
    sub: { organisationId: number; stripeSubscriptionId: string; billingCycle: BillingCycle },
    newPlan: SubscriptionPlan,
    billingCycle: BillingCycle,
    priceData: Stripe.SubscriptionUpdateParams.Item.PriceData,
    quantity: number,
    kind: ChangeKind = 'UPGRADE',
  ) {
    const stripeSub = await this.stripeService.stripe.subscriptions.retrieve(
      sub.stripeSubscriptionId,
    );
    const itemId = stripeSub.items?.data?.[0]?.id;
    if (!itemId) {
      throw new BadRequestException('Your subscription has no billable item to change.');
    }

    const isTrialing = stripeSub.status === 'trialing';
    const isSwitch = kind === 'SWITCH';
    const sameCycle = billingCycle === sub.billingCycle;
    // Upgrading to a plan that is itself trialled (Saveful Connect → Complete)
    // swaps the plan and leaves the trial running: nothing to bill, no card.
    // A same-price switch never ends a trial either.
    const keepsTrial = isTrialing && (newPlan.trialDays > 0 || isSwitch);

    // Refuse before the trial is ended rather than after. Stripe would reject
    // the update anyway, but its message reads as a declined card, which is
    // misleading for someone who never had one.
    if (isTrialing && !keepsTrial && !(await this.hasPaymentMethod(stripeSub))) {
      this.paymentMethodRequired();
    }

    // Ending a trial anchors the first paid period to today on its own, so
    // setting billing_cycle_anchor as well would conflict.
    const timing: Stripe.SubscriptionUpdateParams =
      keepsTrial || isSwitch
        ? { proration_behavior: 'none' }
        : isTrialing
          ? { trial_end: 'now', proration_behavior: 'none' }
          : sameCycle
            ? { proration_behavior: 'always_invoice' }
            : { billing_cycle_anchor: 'now', proration_behavior: 'always_invoice' };

    let updated: Stripe.Subscription;
    try {
      updated = await this.stripeService.stripe.subscriptions.update(
        sub.stripeSubscriptionId,
        {
          items: [{ id: itemId, price_data: priceData, quantity }],
          ...timing,
          metadata: {
            orgId: String(sub.organisationId),
            planId: String(newPlan.id),
            billingCycle,
          },
        },
      );
    } catch (err) {
      this.throwFriendlyStripeError(err, 'Could not upgrade your plan right now.');
    }

    // Written now rather than waiting on the webhook so the client can render
    // the new plan the moment it refetches.
    await this.prisma.orgSubscription.update({
      where: { organisationId: sub.organisationId },
      data: {
        planId: newPlan.id,
        billingCycle,
        quantity,
        pendingPlanId: null,
        pendingBillingCycle: null,
        pendingChangeEffectiveAt: null,
      },
    });

    const periodEnd = readItemPeriodEnd(updated);
    this.logger.log(
      `Plan ${isSwitch ? 'switched' : 'upgraded'} immediately: org=${sub.organisationId} ` +
        `plan=${newPlan.name} cycle=${billingCycle} qty=${quantity} keepsDate=${isSwitch || sameCycle}`,
    );

    const trialEnd = keepsTrial && updated.trial_end ? new Date(updated.trial_end * 1000) : null;

    return {
      type: 'UPGRADED' as const,
      planId: newPlan.id,
      planDisplayName: newPlan.displayName,
      billingCycle,
      effectiveAt: new Date(),
      nextBillingDate: trialEnd ?? periodEnd,
      message: keepsTrial
        ? `You're now on ${newPlan.displayName}. Your free trial continues` +
          (trialEnd ? ` until ${trialEnd.toDateString()}.` : '.')
        : isSwitch
          ? `You're now on ${newPlan.displayName}. Nothing is charged today, and your renewal date stays the same.`
          : sameCycle
            ? `You're now on ${newPlan.displayName}. You've been charged the difference for the rest of this ` +
              'billing period, and your renewal date stays the same.'
            : `You're now on ${newPlan.displayName}. Your new billing cycle starts today.`,
    };
  }

  private async scheduleChangeAtPeriodEnd(
    sub: { organisationId: number; stripeSubscriptionId: string },
    newPlan: SubscriptionPlan,
    billingCycle: BillingCycle,
    priceData: Stripe.SubscriptionUpdateParams.Item.PriceData,
    quantity: number,
    kind: ChangeKind = 'DOWNGRADE',
  ) {
    const stripe = this.stripeService.stripe;

    let schedule: Stripe.SubscriptionSchedule;
    try {
      schedule = await stripe.subscriptionSchedules.create({
        from_subscription: sub.stripeSubscriptionId,
      });
    } catch (err) {
      this.throwFriendlyStripeError(err, 'Could not schedule this plan change.');
    }

    const currentPhase = schedule.phases?.[0];
    if (!currentPhase?.end_date) {
      throw new BadRequestException(
        'Your subscription has no billing period end, so a change cannot be scheduled.',
      );
    }

    // Phase one replays what the org already paid for; phase two swaps the
    // price in the moment that period closes. `release` hands the subscription
    // back to normal renewal afterwards.
    let updated: Stripe.SubscriptionSchedule;
    try {
      updated = await stripe.subscriptionSchedules.update(schedule.id, {
        end_behavior: 'release',
        phases: [
          {
            items: currentPhase.items.map((item) => ({
              price: typeof item.price === 'string' ? item.price : item.price.id,
              quantity: item.quantity ?? 1,
            })),
            start_date: currentPhase.start_date,
            end_date: currentPhase.end_date,
            proration_behavior: 'none',
          },
          {
            items: [{ price_data: priceData, quantity }],
            // One period on the new price, after which the schedule releases and
            // the subscription renews normally.
            duration: { interval: priceData.recurring.interval, interval_count: 1 },
            proration_behavior: 'none',
            metadata: {
              orgId: String(sub.organisationId),
              planId: String(newPlan.id),
              billingCycle,
            },
          },
        ],
      });
    } catch (err) {
      this.throwFriendlyStripeError(err, 'Could not schedule this plan change.');
    }

    const effectiveAt = new Date(currentPhase.end_date * 1000);

    await this.prisma.orgSubscription.update({
      where: { organisationId: sub.organisationId },
      data: {
        pendingPlanId: newPlan.id,
        pendingBillingCycle: billingCycle,
        pendingChangeEffectiveAt: effectiveAt,
        stripeScheduleId: updated.id,
      },
    });

    this.logger.log(
      `Plan ${kind.toLowerCase()} scheduled: org=${sub.organisationId} plan=${newPlan.name} ` +
        `effective=${effectiveAt.toISOString()} schedule=${updated.id}`,
    );

    return {
      type: 'SCHEDULED' as const,
      planId: newPlan.id,
      planDisplayName: newPlan.displayName,
      billingCycle,
      effectiveAt,
      nextBillingDate: effectiveAt,
      message:
        `You'll ${kind === 'SWITCH' ? 'switch' : 'move'} to ${newPlan.displayName} on ` +
        `${effectiveAt.toDateString()}. Nothing is charged today.`,
    };
  }

  /** Stripe-hosted billing portal for card updates, invoices and cancellation. */
  async createPortalSession(caller: Jwtpayload) {
    const org = await this.assertBillableOrgAdmin(caller);

    const subscription = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: org.id },
    });
    if (!subscription?.stripeCustomerId) {
      throw new NotFoundException('No billing account found for your organisation.');
    }

    await this.syncSiteQuantity(org.id);

    const appUrl = this.websiteOrigin();
    const session = await this.stripeService.stripe.billingPortal.sessions.create({
      customer: subscription.stripeCustomerId,
      return_url: `${appUrl}/business/plans`,
    });

    return { portalUrl: session.url };
  }

  /** Cancels at period end so the org keeps access until it has paid through. */
  async cancelSubscription(caller: Jwtpayload) {
    const org = await this.assertBillableOrgAdmin(caller);

    const subscription = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: org.id },
    });
    if (!subscription) {
      throw new NotFoundException('No subscription to cancel.');
    }

    // A scheduled downgrade would otherwise keep the subscription alive past
    // the cancellation date.
    await this.releaseSchedule(org.id, subscription.stripeScheduleId);

    // A local trial has no Stripe object behind it.
    if (!subscription.stripeSubscriptionId) {
      await this.prisma.orgSubscription.update({
        where: { organisationId: org.id },
        data: {
          status: SubscriptionStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelAtPeriodEnd: false,
        },
      });
      return { message: 'Your trial has been cancelled.' };
    }

    try {
      await this.stripeService.stripe.subscriptions.update(
        subscription.stripeSubscriptionId,
        { cancel_at_period_end: true },
      );
    } catch (err) {
      this.throwFriendlyStripeError(err, 'Could not cancel your plan right now.');
    }

    await this.prisma.orgSubscription.update({
      where: { organisationId: org.id },
      data: { cancelAtPeriodEnd: true, cancelledAt: new Date() },
    });

    return {
      message: 'Your subscription will end at the close of the current billing period.',
      accessUntil: subscription.currentPeriodEnd,
    };
  }

  /**
   * Undoes a scheduled cancellation while the paid period is still running.
   * Cancelling only flags the subscription, so nothing has to be rebuilt — the
   * flag is simply cleared and billing resumes on its original date.
   */
  async resumeSubscription(caller: Jwtpayload) {
    const org = await this.assertBillableOrgAdmin(caller);

    const subscription = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: org.id },
      include: { plan: { select: { displayName: true } } },
    });
    if (!subscription) {
      throw new NotFoundException('No subscription to resume.');
    }
    if (!subscription.cancelAtPeriodEnd) {
      throw new ConflictException('Your subscription is not scheduled to cancel.');
    }

    // A cancelled local trial has no Stripe object to revive; it must be
    // repurchased through Checkout.
    if (!subscription.stripeSubscriptionId) {
      throw new ConflictException(
        'This subscription cannot be resumed. Please choose a plan to start again.',
      );
    }

    try {
      await this.stripeService.stripe.subscriptions.update(
        subscription.stripeSubscriptionId,
        { cancel_at_period_end: false },
      );
    } catch (err) {
      this.throwFriendlyStripeError(err, 'Could not resume your plan right now.');
    }

    await this.prisma.orgSubscription.update({
      where: { organisationId: org.id },
      data: { cancelAtPeriodEnd: false, cancelledAt: null },
    });

    this.logger.log(`Subscription resumed: org=${org.id}`);

    return {
      message: `Your ${subscription.plan.displayName} plan will continue as normal.`,
      nextBillingDate: subscription.currentPeriodEnd,
    };
  }

  // ─── Billing history ───────────────────────────────────────────────────────
  async listPayments(caller: Jwtpayload) {
    if (!caller.orgId) throw new ForbiddenException('Not part of an organisation');

    const payments = await this.prisma.payment.findMany({
      where: { organisationId: caller.orgId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return payments.map((p) => ({
      id: p.id,
      amount: p.amountCents / 100,
      currency: p.currency,
      status: p.status,
      description: p.description,
      invoiceUrl: p.hostedInvoiceUrl,
      invoicePdf: p.invoicePdfUrl,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      paidAt: p.paidAt,
      createdAt: p.createdAt,
    }));
  }

  // ─── Enterprise (no checkout — sales lead) ─────────────────────────────────

  async submitEnterpriseEnquiry(caller: Jwtpayload, dto: EnterpriseEnquiryDto) {
    const enquiry = await this.prisma.enterpriseEnquiry.create({
      data: {
        organisationId: caller.orgId ?? null,
        firstName: dto.firstName,
        lastName: dto.lastName,
        businessName: dto.businessName,
        businessType: dto.businessType,
        mobile: dto.mobile,
        locationBand: dto.locationBand,
        contactWindow: dto.contactWindow,
        message: dto.message,
      },
    });

    this.logger.log(
      `Enterprise enquiry ${enquiry.id} from org=${caller.orgId ?? 'n/a'} (${dto.businessName})`,
    );

    return {
      message: "Thanks! We've received your request.",
      detail: 'A Saveful Enterprise Specialist will contact you within one business day.',
      enquiryId: enquiry.id,
    };
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  /**
   * Whether Stripe quantity tracks site count. The module multi-site plans bill
   * per site; the legacy flat-fee Multi Site is seeded with isPerSite false.
   */
  private chargesPerSite(plan: { isPerSite: boolean }) {
    return plan.isPerSite;
  }

  private async resolveQuantity(
    orgId: number,
    plan: { isPerSite: boolean },
  ): Promise<number> {
    if (!this.chargesPerSite(plan)) return 1;
    const siteCount = await this.prisma.site.count({ where: { organisationId: orgId } });
    return Math.max(1, siteCount);
  }

  /**
   * Keeps Stripe quantity aligned with the plan: site count on per-site plans,
   * 1 otherwise (legacy Multi Site is a flat fee). Failures are logged, not thrown.
   */
  async syncSiteQuantity(orgId: number): Promise<void> {
    try {
      const model = await this.prisma.organisation.findUnique({
        where: { id: orgId },
        select: { billingModel: true },
      });
      if (model?.billingModel === BillingModel.MODULES) {
        // S16: a site added or removed changes the module items, not a plan quantity.
        if (this.moduleBillingSync) await this.moduleBillingSync(orgId);
        return;
      }

      const sub = await this.prisma.orgSubscription.findUnique({
        where: { organisationId: orgId },
        include: { plan: { select: { isPerSite: true, name: true } } },
      });

      if (!sub?.stripeSubscriptionId) return;
      if (!LIVE_STATUSES.includes(sub.status)) return;

      const quantity = await this.resolveQuantity(orgId, sub.plan);
      if (quantity === sub.quantity) return;

      const itemId = await this.currentItemId(sub.stripeSubscriptionId);
      await this.stripeService.stripe.subscriptions.update(sub.stripeSubscriptionId, {
        items: [{ id: itemId, quantity }],
        proration_behavior: this.chargesPerSite(sub.plan) ? 'create_prorations' : 'none',
      });

      await this.prisma.orgSubscription.update({
        where: { organisationId: orgId },
        data: { quantity },
      });

      this.logger.log(
        `Subscription quantity synced: org=${orgId} qty=${quantity} plan=${sub.plan.name}`,
      );
    } catch (err) {
      this.logger.error(
        `Failed to sync subscription quantity for org=${orgId}: ${(err as Error).message}`,
      );
    }
  }

  /** Region-aware price for a plan and cycle, in the shape Stripe wants. */
  private async buildRecurringPriceData(
    plan: SubscriptionPlan,
    region: Region | null,
    billingCycle: BillingCycle,
  ): Promise<Stripe.SubscriptionUpdateParams.Item.PriceData> {
    const currency = currencyForRegion(region);
    const isInr = currency === STRIPE_CURRENCY_INR;
    const isAnnual = billingCycle === BillingCycle.ANNUAL;

    const amount = isAnnual
      ? (isInr ? plan.priceAnnualInr : plan.priceAnnual)
      : (isInr ? plan.priceMonthlyInr : plan.priceMonthly);

    if (amount === null || amount === undefined) {
      throw new BadRequestException(
        `The ${plan.displayName} plan has no ${currency.toUpperCase()} ` +
          `${billingCycle.toLowerCase()} price configured.`,
      );
    }

    return {
      currency,
      product: await this.ensureStripeProduct(plan),
      unit_amount: Math.round(amount * 100),
      recurring: { interval: isAnnual ? 'year' : 'month' },
    };
  }

  /**
   * Subscription items can only reference a real Product, so each plan gets one
   * on first use and the id is cached on the plan row.
   */
  private async ensureStripeProduct(plan: SubscriptionPlan): Promise<string> {
    if (plan.stripeProductId) {
      try {
        const existing = await this.stripeService.stripe.products.retrieve(
          plan.stripeProductId,
        );
        if (!existing.deleted) return existing.id;
      } catch {
        this.logger.warn(
          `Stripe product ${plan.stripeProductId} not retrievable — recreating for ${plan.name}`,
        );
      }
    }

    const product = await this.stripeService.stripe.products.create({
      name: `Saveful — ${plan.displayName}`,
      metadata: { planId: String(plan.id), planName: plan.name },
    });

    await this.prisma.subscriptionPlan.update({
      where: { id: plan.id },
      data: { stripeProductId: product.id },
    });

    return product.id;
  }

  /** Module first, then monthly list price, then cycle — see plan-change.rules.ts. */
  private resolveDirection(
    currentPlan: SubscriptionPlan,
    newPlan: SubscriptionPlan,
    currentCycle: BillingCycle,
    newCycle: BillingCycle,
    region: Region | null,
  ): PlanChange | null {
    return resolvePlanChange({
      currentPlan,
      newPlan,
      currentCycle,
      newCycle,
      tierAmount: (plan) => this.tierAmount(plan as SubscriptionPlan, region),
    });
  }

  private tierAmount(
    plan: Pick<SubscriptionPlan, 'priceMonthly' | 'priceMonthlyInr'>,
    region: Region | null,
  ): number {
    const isInr = currencyForRegion(region) === STRIPE_CURRENCY_INR;
    return (isInr ? plan.priceMonthlyInr : plan.priceMonthly) ?? 0;
  }

  private async currentItemId(stripeSubscriptionId: string): Promise<string> {
    const sub = await this.stripeService.stripe.subscriptions.retrieve(stripeSubscriptionId);
    const itemId = sub.items?.data?.[0]?.id;
    if (!itemId) {
      throw new BadRequestException('Your subscription has no billable item.');
    }
    return itemId;
  }

  /**
   * Stripe's own error copy is full of parameter names and unix timestamps —
   * never safe to show a business owner. Log the raw message, then surface a
   * short sentence they can act on.
   */
  private throwFriendlyStripeError(err: unknown, fallback: string): never {
    const stripeMessage =
      err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : '';
    this.logger.error(`Stripe billing failure: ${stripeMessage || String(err)}`);

    const lower = stripeMessage.toLowerCase();
    if (lower.includes('trial') && lower.includes('billing_cycle_anchor')) {
      throw new BadRequestException(
        'We could not change your plan while your free trial is still active. Please try again, or contact support if this keeps happening.',
      );
    }
    // Checked before the generic card branch: "no attached payment source"
    // contains the word "payment", and would otherwise be reported as a
    // decline to someone who has never entered a card.
    if (
      lower.includes('no attached payment source') ||
      lower.includes('no payment source') ||
      lower.includes('default payment method')
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        error: BILLING_ERROR.PAYMENT_METHOD_REQUIRED,
        message:
          'Add a payment method to continue. There is no card on file to charge yet.',
        action: 'OPEN_BILLING_PORTAL',
      });
    }
    if (lower.includes('card') || lower.includes('payment') || lower.includes('insufficient')) {
      throw new BadRequestException(
        'Your card could not be charged. Please update your payment method and try again.',
      );
    }
    if (lower.includes('no such subscription') || lower.includes('resource_missing')) {
      throw new BadRequestException(
        'We could not find your subscription. Please contact support or choose a plan again.',
      );
    }

    throw new BadRequestException(fallback);
  }

  /** Releases a Stripe schedule (if any) and clears the local pending change. */
  private async releaseSchedule(orgId: number, scheduleId: string | null): Promise<void> {
    if (scheduleId) {
      try {
        await this.stripeService.stripe.subscriptionSchedules.release(scheduleId);
      } catch (err) {
        // Already released or completed — the local cleanup below still applies.
        this.logger.warn(
          `Could not release schedule ${scheduleId}: ${(err as Error).message}`,
        );
      }
    }

    await this.prisma.orgSubscription.update({
      where: { organisationId: orgId },
      data: {
        pendingPlanId: null,
        pendingBillingCycle: null,
        pendingChangeEffectiveAt: null,
        stripeScheduleId: null,
      },
    });
  }

  /**
   * Blocks a second Checkout while a Stripe subscription is already live. Rows
   * left by the old card-free trial have no Stripe object behind them, so they
   * are allowed through — Checkout is how they convert.
   */
  private async assertNoLiveSubscription(orgId: number): Promise<void> {
    const sub = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: orgId },
      include: { plan: { select: { displayName: true } } },
    });

    if (!sub?.stripeSubscriptionId) return;
    if (!LIVE_STATUSES.includes(sub.status)) return;

    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      error: BILLING_ERROR.PLAN_CHANGE_REQUIRED,
      message:
        `Your organisation is already on ${sub.plan.displayName}. ` +
        'Switch plans instead of starting a new subscription.',
      currentPlanId: sub.planId,
      status: sub.status,
    });
  }

  private async requireStripeSubscription(orgId: number) {
    const sub = await this.prisma.orgSubscription.findUnique({
      where: { organisationId: orgId },
      include: { plan: true },
    });

    if (!sub || !LIVE_STATUSES.includes(sub.status) || !sub.stripeSubscriptionId) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: BILLING_ERROR.NO_ACTIVE_SUBSCRIPTION,
        message: 'You have no active subscription to change. Please choose a plan.',
      });
    }

    return { ...sub, stripeSubscriptionId: sub.stripeSubscriptionId };
  }

  /** S16: plan checkout, trials and plan changes do not apply once an organisation is on module billing. */
  private assertPlanBilling(org: { billingModel?: BillingModel | null }) {
    if (org.billingModel === BillingModel.MODULES) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: BILLING_ERROR.MODULE_BILLING_ACTIVE,
        message: 'Your organisation is billed per site and module. Change modules in Modules instead.',
      });
    }
  }

  // ─── S16 hooks: module billing lives in the Savers module and registers here ───

  private moduleBillingSync: ((orgId: number) => Promise<void>) | null = null;

  /** S16: module billing registers its sync, called instead of the plan quantity sync for MODULES orgs. */
  registerModuleBillingSync(fn: (orgId: number) => Promise<void>): void {
    this.moduleBillingSync = fn;
  }

  /** S16: releases the plan change schedule (if any) before an organisation moves to module billing. */
  async releasePlanSchedule(orgId: number, scheduleId: string | null): Promise<void> {
    await this.releaseSchedule(orgId, scheduleId);
  }

  private async assertBillableOrgAdmin(caller: Jwtpayload) {
    if (!caller.orgId) throw new ForbiddenException('Not part of an organisation');

    if (!requiresBilling(caller.orgType)) {
      throw new ForbiddenException(
        'Your organisation has free lifetime access — no subscription is required.',
      );
    }

    if (caller.orgRole !== OrgRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only an organisation admin can manage billing.');
    }

    const org = await this.prisma.organisation.findUnique({
      where: { id: caller.orgId },
    });
    if (!org) throw new NotFoundException('Organisation not found');
    return org;
  }

  private async assertPurchasablePlan(planId: number, caller: Jwtpayload) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!plan || !plan.isActive) throw new NotFoundException('Plan not found');

    if (plan.contactSalesOnly) {
      throw new BadRequestException(
        'The Enterprise plan is quote-based. Please submit an enterprise enquiry instead.',
      );
    }

    if (caller.orgType && !plan.applicableOrgTypes.includes(caller.orgType)) {
      throw new ForbiddenException('That plan is not available for your organisation type.');
    }

    return plan;
  }

  /** Checkout and portal return to the website, not the API host. */
  private websiteOrigin() {
    const frontend = this.config.get<string>('FRONTEND_URL')?.trim().replace(/\/$/, '');
    const app = this.config.get<string>('APP_URL', 'http://localhost:3000').replace(/\/$/, '');
    return frontend || app;
  }
}




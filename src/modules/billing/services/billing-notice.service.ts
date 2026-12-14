import { Injectable, Logger, Optional } from '@nestjs/common';
import { EnterpriseRole, OrgRole, Prisma } from '@prisma/client';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { NotificationService } from '../../notifications/services/notification.service';

export const BILLING_NOTICE_KIND = { FAILED: 'PAYMENT_FAILED', RECOVERED: 'PAYMENT_RECOVERED' } as const;
export type BillingNoticeKind = (typeof BILLING_NOTICE_KIND)[keyof typeof BILLING_NOTICE_KIND];

/** Push `data.type` values; the business app opens its billing screen on these. */
export const BILLING_NOTICE_TYPE = {
  PAYMENT_FAILED: 'BILLING_PAYMENT_FAILED',
  PAYMENT_RECOVERED: 'BILLING_PAYMENT_RECOVERED',
} as const;

const BILLING_DEEP_LINK = 'savefulbusiness://billing';

const money = (minor: number, currency: string) => {
  try {
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: currency.toUpperCase(),
      currencyDisplay: 'narrowSymbol',
    }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Only Stripe's own https pages are linked from an email. */
function safeInvoiceUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'stripe.com' || u.hostname.endsWith('.stripe.com')) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** DRAFT copy, awaiting sign-off (S16 task 7, client Q3; no design). */
export function paymentFailedCopy(amountMinor: number, currency: string) {
  return {
    title: "Your payment didn't go through",
    body: "Your Saveful payment didn't go through. Please check your card details.",
    emailLines: [
      `Your Saveful payment of ${money(amountMinor, currency)} didn't go through. Please check your card details.`,
      'You can update your card in Billing in the Saveful for Business app or the Saveful portal. We will try the payment again.',
    ],
  };
}

/** DRAFT copy, awaiting sign-off (S16 task 7). */
export function paymentRecoveredCopy(amountMinor: number, currency: string) {
  return {
    title: 'Payment received, thanks',
    body: `We've received your Saveful payment of ${money(amountMinor, currency)}. Thanks!`,
    emailLines: [`We've received your Saveful payment of ${money(amountMinor, currency)}. Thanks!`],
  };
}

/**
 * Tells an organisation's admins about a failed subscription payment (once per invoice attempt) and, after a failure,
 * that the payment went through (S16 task 7). PLAN and MODULES organisations alike. Access rules on PAST_DUE are not
 * changed here. The notice row is written first with a unique key, so Stripe's retried or duplicate events send
 * nothing twice; if the push cannot even be queued, the row is removed and the error rethrown so Stripe retries.
 */
@Injectable()
export class BillingNoticeService {
  private readonly logger = new Logger(BillingNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly email?: EmailQueueService,
  ) {}

  async paymentFailed(organisationId: number, invoice: Stripe.Invoice): Promise<boolean> {
    const attempt = Math.max(1, invoice.attempt_count ?? 1);
    const amount = invoice.amount_due ?? 0;
    const currency = invoice.currency ?? 'aud';
    const copy = paymentFailedCopy(amount, currency);
    return this.notify(organisationId, invoice, BILLING_NOTICE_KIND.FAILED, attempt, amount, currency, {
      ...copy,
      type: BILLING_NOTICE_TYPE.PAYMENT_FAILED,
      link: safeInvoiceUrl(invoice.hosted_invoice_url),
    });
  }

  /** Only after a failure on the same invoice: an ordinary renewal sends nothing. */
  async paymentRecovered(organisationId: number, invoice: Stripe.Invoice): Promise<boolean> {
    if (!invoice.id) return false;
    const failed = await this.prisma.billingPaymentNotice.findFirst({
      where: { stripeInvoiceId: invoice.id, kind: BILLING_NOTICE_KIND.FAILED },
      select: { id: true },
    });
    if (!failed) return false;
    const amount = invoice.amount_paid || invoice.amount_due || 0;
    const currency = invoice.currency ?? 'aud';
    const copy = paymentRecoveredCopy(amount, currency);
    return this.notify(organisationId, invoice, BILLING_NOTICE_KIND.RECOVERED, 0, amount, currency, {
      ...copy,
      type: BILLING_NOTICE_TYPE.PAYMENT_RECOVERED,
      link: null,
    });
  }

  private async notify(
    organisationId: number,
    invoice: Stripe.Invoice,
    kind: BillingNoticeKind,
    attempt: number,
    amountMinor: number,
    currency: string,
    copy: { title: string; body: string; emailLines: string[]; type: string; link: string | null },
  ): Promise<boolean> {
    if (!invoice.id) return false;
    let noticeId: number;
    try {
      const row = await this.prisma.billingPaymentNotice.create({
        data: {
          organisationId,
          stripeInvoiceId: invoice.id,
          kind,
          attempt,
          amountMinor,
          currency: currency.toUpperCase(),
        },
        select: { id: true },
      });
      noticeId = row.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.logger.log(`Billing ${kind} notice for invoice ${invoice.id} attempt ${attempt} already sent`);
        return false;
      }
      throw err;
    }

    const admins = await this.prisma.orgMemeberShip.findMany({
      where: {
        organisationId,
        user: { isActive: true },
        OR: [
          { orgRole: { in: [OrgRole.SUPER_ADMIN, OrgRole.ORG_ADMIN] } },
          { enterpriseRole: EnterpriseRole.SUPER_ADMIN },
        ],
      },
      select: { userId: true, user: { select: { email: true } } },
    });
    const userIds = [...new Set(admins.map((a) => a.userId))];
    if (!userIds.length) {
      this.logger.warn(`Billing ${kind} for org=${organisationId}: no active admin to tell`);
      return true;
    }

    try {
      await this.notifications?.send({
        title: copy.title,
        body: copy.body,
        data: { type: copy.type, organisationId: String(organisationId), invoiceId: invoice.id },
        deepLink: BILLING_DEEP_LINK,
        targetUserIds: userIds.map(String),
        targetApp: 'business',
        priority: 'high',
        allowEmptyTargets: true,
      });
    } catch (err) {
      // Not even queued: undo the marker so Stripe's retry sends it.
      await this.prisma.billingPaymentNotice.delete({ where: { id: noticeId } }).catch(() => undefined);
      throw err;
    }

    const lines = copy.link ? [...copy.emailLines, `Pay or update your card here: ${copy.link}`] : copy.emailLines;
    const html =
      `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">` +
      copy.emailLines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
      (copy.link ? `<p><a href="${escapeHtml(copy.link)}">Pay or update your card</a></p>` : '') +
      `</div>`;
    for (const address of new Set(admins.map((a) => a.user.email).filter(Boolean))) {
      try {
        await this.email?.sendSaversNotification({ to: address, subject: copy.title, text: lines.join('\n\n'), html });
      } catch (err) {
        this.logger.warn(`Billing ${kind} email to one admin of org=${organisationId} failed: ${(err as Error).message}`);
      }
    }
    this.logger.log(`Billing ${kind} notice sent: org=${organisationId} invoice=${invoice.id} attempt=${attempt}`);
    return true;
  }
}

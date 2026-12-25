import { Injectable, Logger } from '@nestjs/common';
import { EnterpriseRole, OrgRole, SiteRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { NotificationService } from '../../notifications/services/notification.service';

/** Injection token, so specs (and apps without NotificationModule) can swap the sender. */
export const SAVERS_BUSINESS_NOTIFIER = Symbol('SAVERS_BUSINESS_NOTIFIER');

/** Business notification types (SPEC §9); `data.type` of the push. Later milestones send the rest. */
export const SAVERS_BUSINESS_NOTIFICATION_TYPES = [
  'SAVERS_NEW_ORDER',
  'SAVERS_ORDER_CANCELLED',
  'SAVERS_WINDOW_STARTING',
  'SAVERS_NO_SHOW',
  'SAVERS_ISSUE_RAISED',
  'SAVERS_PAYOUT_FAILED',
  'SAVERS_LISTING_EXPIRING',
  'SAVERS_VERIFICATION_CHANGED',
  'SAVERS_RECURRING_CONFIRM',
] as const;
export type SaversBusinessNotificationType =
  (typeof SAVERS_BUSINESS_NOTIFICATION_TYPES)[number];

/** Channel per type (CONTRACT B.9). */
export const SAVERS_NOTIFICATION_CHANNELS = ['PUSH', 'EMAIL', 'BOTH', 'OFF'] as const;
export type SaversNotificationChannel = (typeof SAVERS_NOTIFICATION_CHANNELS)[number];

/** S14c: a type with no stored preference goes by push. */
export const DEFAULT_SAVERS_NOTIFICATION_CHANNEL: SaversNotificationChannel =
  'PUSH';

/** Who gets a notification by which channel, from their stored preferences (S14c, CONTRACT B.9). */
export function splitByChannel(
  userIds: readonly number[],
  prefs: readonly { userId: number; channel: string }[],
): { push: number[]; email: number[] } {
  const chosen = new Map(prefs.map((p) => [p.userId, p.channel as SaversNotificationChannel]));
  const push: number[] = [];
  const email: number[] = [];
  for (const id of userIds) {
    const channel = chosen.get(id) ?? DEFAULT_SAVERS_NOTIFICATION_CHANNEL;
    if (channel === 'PUSH' || channel === 'BOTH') push.push(id);
    if (channel === 'EMAIL' || channel === 'BOTH') email.push(id);
  }
  return { push, email };
}

export interface ListingExpiringNotice {
  organisationId: number;
  siteId: number;
  listingId: string;
  name: string;
  remaining: number;
  collectionEnd: Date;
  timezone: string;
}

export interface NewOrderNotice {
  organisationId: number;
  siteId: number;
  orderId: string;
  reference: string;
  units: number;
  collectionStart: Date;
  timezone: string;
}

export interface WindowStartingNotice {
  organisationId: number;
  siteId: number;
  windowStart: Date;
  orders: number;
  items: number;
  timezone: string;
}

export interface OrderCancelledNotice {
  organisationId: number;
  siteId: number;
  orderId: string;
  reference: string;
  by: 'CONSUMER' | 'ADMIN';
}

export interface NoShowNotice {
  organisationId: number;
  siteId: number;
  orderId: string;
  reference: string;
}

/** S11c: a consumer reported a problem with an order (R-ORD-33). */
export interface IssueRaisedNotice {
  organisationId: number;
  siteId: number;
  issueId: string;
  orderId: string;
  reference: string;
}

/** A transfer that failed for good (`reference` set), or a bank payout of several transfers that failed. */
export interface PayoutFailedNotice {
  organisationId: number;
  reference: string | null;
}

/**
 * S14a (SPEC §5.8, SAVERS_RECURRING_CONFIRM): a recurring rule generated a draft that needs the business to confirm.
 * `reason`: CONFIRM (the rule asks every time), DECLARATION_EXPIRED (auto-publish paused until the 7-day declaration is
 * renewed), AUTO_PUBLISH_FAILED (auto-publish was refused, e.g. stock or payouts; `code` says why).
 */
export interface RecurringConfirmNotice {
  organisationId: number;
  siteId: number;
  listingId: string;
  ruleId: string;
  name: string;
  collectionStart: Date;
  timezone: string;
  /** When the push is sent, to say "today's" or "tomorrow's" */
  now: Date;
  reason: 'CONFIRM' | 'DECLARATION_EXPIRED' | 'AUTO_PUBLISH_FAILED';
  code?: string | null;
}

export interface SaversBusinessNotifier {
  /** S14a: SAVERS_RECURRING_CONFIRM. */
  recurringConfirm(notice: RecurringConfirmNotice): Promise<void>;
  verificationChanged(organisationId: number): Promise<void>;
  /** S7b: an order was paid (SPEC §9 SAVERS_NEW_ORDER). */
  newOrder(notice: NewOrderNotice): Promise<void>;
  /** R-LST-21: 30 minutes before collection ends with food left. */
  listingExpiring(notice: ListingExpiringNotice): Promise<void>;
  /** S8c: 15 min before a window with paid orders (SPEC §9 SAVERS_WINDOW_STARTING). */
  windowStarting(notice: WindowStartingNotice): Promise<void>;
  /** S9: the consumer or Saveful cancelled a paid order (SPEC §9 SAVERS_ORDER_CANCELLED). */
  orderCancelled(notice: OrderCancelledNotice): Promise<void>;
  /** S8b: R-ORD-30 (SPEC §9 SAVERS_NO_SHOW). */
  noShow(notice: NoShowNotice): Promise<void>;
  /** S8b: R-PAY-06 (SPEC §9 SAVERS_PAYOUT_FAILED). */
  payoutFailed(notice: PayoutFailedNotice): Promise<void>;
  /** S11c: R-ORD-33 (SPEC §9 SAVERS_ISSUE_RAISED). */
  issueRaised(notice: IssueRaisedNotice): Promise<void>;
  /**
   * S13 (R-PAY-07): the monthly statement is ready; email it, CSV attached, to the organisation's admins except
   * `alreadySent`. Resolves the addresses it reached now and whether every admin has it (`complete`, also true when
   * there is nobody to send to); the job stores the addresses and retries the rest next hour, so nobody gets it twice.
   */
  statementReady(notice: StatementReadyNotice, alreadySent: readonly string[]): Promise<StatementDelivery>;
}

export interface StatementDelivery {
  sentTo: string[];
  complete: boolean;
}

export interface StatementReadyNotice {
  organisationId: number;
  statementId: string;
  /** YYYY-MM */
  period: string;
  currency: string;
  netMinor: number;
  grossMinor: number;
  feesMinor: number;
  commissionMinor: number;
  refundsMinor: number;
  donatedBySavefulMinor: number;
  donationRecipientName: string | null;
  csv: string;
  filename: string;
}

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(minor / 100);

/** DRAFT copy, awaiting sign-off (no design). "November 2026". */
export function statementCopy(n: StatementReadyNotice): { subject: string; lines: string[] } {
  const [y, m] = n.period.split('-').map(Number);
  const month = new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
  const lines = [
    `Here is your Saveful Savers statement for ${month}.`,
    `Sales: ${money(n.grossMinor, n.currency)}`,
    `Refunds: ${money(n.refundsMinor, n.currency)}`,
    `Payment processing fees: ${money(n.feesMinor, n.currency)}`,
    `Saveful commission: ${money(n.commissionMinor, n.currency)}`,
    `Net earnings: ${money(n.netMinor, n.currency)}`,
  ];
  if (n.donatedBySavefulMinor > 0 && n.donationRecipientName) {
    lines.push(`Saveful donated ${money(n.donatedBySavefulMinor, n.currency)} from its commission on your sales to ${n.donationRecipientName}.`);
  }
  lines.push('Every sale is in the attached CSV. You can also see your payments in the Saveful for Business app.');
  return { subject: `Your Saveful Savers statement for ${month}`, lines };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_ISSUE_RAISED; no design yet). Never the consumer's details. */
export function issueRaisedCopy(n: IssueRaisedNotice): { title: string; body: string } {
  return {
    title: 'Problem reported',
    body: `A customer reported a problem with order #${n.reference.slice(-4)}. Saveful will be in touch; you can reply from Customer issues.`,
  };
}

/**
 * DRAFT copy, awaiting sign-off (no design for this notification yet). Title from SPEC §4 R-ACT-04.
 */
export const VERIFICATION_CHANGED_COPY = {
  title: 'Verification status changed',
  body: 'Your payout account needs attention. New Saveful Savers listings are paused until it is verified again.',
} as const;

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_LISTING_EXPIRING; no design yet). */
export function listingExpiringCopy(n: ListingExpiringNotice): {
  title: string;
  body: string;
} {
  const time = new Intl.DateTimeFormat('en-AU', {
    timeZone: n.timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(n.collectionEnd)
    .replace(/\s/g, '');
  return {
    title: 'Listing about to end',
    body: `${n.name}: ${n.remaining} left and collection ends at ${time}. You can relist or donate what's left.`,
  };
}

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_NEW_ORDER; no design yet). Staff see `#` + last 4 (R-ORD-11). */
export function newOrderCopy(n: NewOrderNotice): {
  title: string;
  body: string;
} {
  const time = new Intl.DateTimeFormat('en-AU', {
    timeZone: n.timezone,
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(n.collectionStart)
    .replace(/\s(?=[ap]m$)/, '');
  const items = n.units === 1 ? '1 item' : `${n.units} items`;
  return {
    title: 'New Saveful Savers order',
    body: `#${n.reference.slice(-4)}: ${items}, collection from ${time}.`,
  };
}

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_WINDOW_STARTING; no design yet). */
export function windowStartingCopy(n: WindowStartingNotice): {
  title: string;
  body: string;
} {
  const time = new Intl.DateTimeFormat('en-AU', {
    timeZone: n.timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(n.windowStart)
    .replace(/\s/g, '');
  const orders = n.orders === 1 ? '1 order' : `${n.orders} orders`;
  const items = n.items === 1 ? '1 item' : `${n.items} items`;
  return {
    title: 'Collection starting soon',
    body: `${orders} (${items}) to be collected from ${time}.`,
  };
}

/** DRAFT copy, awaiting sign-off (SPEC §5.8 "Confirm today's Bakery Bag"; no design yet). */
export function recurringConfirmCopy(n: RecurringConfirmNotice): { title: string; body: string } {
  const day = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: n.timezone }).format(at);
  const today = day(n.now);
  const tomorrow = day(new Date(n.now.getTime() + 24 * 60 * 60 * 1000));
  const which = day(n.collectionStart) === today ? "today's" : day(n.collectionStart) === tomorrow ? "tomorrow's" : 'the';
  const when = new Intl.DateTimeFormat('en-AU', { timeZone: n.timezone, weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
    .format(n.collectionStart)
    .replace(/\s(?=[ap]m$)/, '');
  const ask = "Confirm it's ready to go out, or it won't be listed.";
  const body =
    n.reason === 'DECLARATION_EXPIRED'
      ? `Collection from ${when}. Auto-publish is paused until you renew the weekly food safety confirmation. ${ask}`
      : n.reason === 'AUTO_PUBLISH_FAILED'
        ? `Collection from ${when}. We couldn't publish it automatically. Check it, then confirm, or it won't be listed.`
        : `Collection from ${when}. ${ask}`;
  return { title: `Confirm ${which} ${n.name}`, body };
}

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_ORDER_CANCELLED; no design yet). */
export function orderCancelledCopy(n: OrderCancelledNotice): { title: string; body: string } {
  const who = n.by === 'CONSUMER' ? 'the customer' : 'Saveful';
  return { title: 'Order cancelled', body: `#${n.reference.slice(-4)} was cancelled by ${who} and refunded. You don't need to prepare it.` };
}

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_NO_SHOW; no design yet). */
export function noShowCopy(n: NoShowNotice): { title: string; body: string } {
  return {
    title: 'Order not collected',
    body: `#${n.reference.slice(-4)} wasn't collected in time. You'll still be paid for it, and you can relist or donate the food.`,
  };
}

/** DRAFT copy, awaiting sign-off (SPEC §9 SAVERS_PAYOUT_FAILED; no design yet). */
export function payoutFailedCopy(n: PayoutFailedNotice): {
  title: string;
  body: string;
} {
  return {
    title: 'Payout failed',
    body: n.reference
      ? `We couldn't send the payout for #${n.reference.slice(-4)}. Check your payout account details.`
      : `A payout to your bank account failed. Check your payout account details.`,
  };
}

/**
 * Sends to the organisation's admins (and the site's users for a site event) through the existing NotificationService
 * (business app push) and/or email, as each user chose per type (S14c, CONTRACT B.9; default push). Statements are
 * always emailed. Never throws: a failed send must not fail a webhook job.
 */
@Injectable()
export class PushSaversBusinessNotifier implements SaversBusinessNotifier {
  private readonly logger = new Logger(PushSaversBusinessNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly email: EmailQueueService,
  ) {}

  async statementReady(n: StatementReadyNotice, alreadySent: readonly string[]): Promise<StatementDelivery> {
    const admins = await this.prisma.orgMemeberShip.findMany({
      where: {
        organisationId: n.organisationId,
        user: { isActive: true },
        OR: [{ orgRole: { in: [OrgRole.SUPER_ADMIN, OrgRole.ORG_ADMIN] } }, { enterpriseRole: EnterpriseRole.SUPER_ADMIN }],
      },
      select: { user: { select: { email: true } } },
    });
    const done = new Set(alreadySent.map((a) => a.toLowerCase()));
    const to = [...new Set(admins.map((a) => a.user.email).filter(Boolean))].filter((a) => !done.has(a.toLowerCase()));
    if (!to.length) return { sentTo: [], complete: true }; // nobody (left) to tell; the statement is still in the app
    const { subject, lines } = statementCopy(n);
    const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</div>`;
    const sentTo: string[] = [];
    for (const address of to) {
      try {
        await this.email.sendSaversStatement({ to: address, subject, text: lines.join('\n\n'), html, attachment: { filename: n.filename, content: n.csv } });
        sentTo.push(address);
      } catch (err) {
        this.logger.warn(`Savers statement ${n.statementId} not emailed to one admin of organisation ${n.organisationId}: ${(err as Error).message}`);
      }
    }
    return { sentTo, complete: sentTo.length === to.length };
  }

  async recurringConfirm(n: RecurringConfirmNotice): Promise<void> {
    await this.send(n.organisationId, n.siteId, 'SAVERS_RECURRING_CONFIRM', recurringConfirmCopy(n), `savefulbusiness://savers/listings/${n.listingId}`, {
      listingId: n.listingId,
      ruleId: n.ruleId,
      siteId: String(n.siteId),
      reason: n.reason,
    });
  }

  async verificationChanged(organisationId: number): Promise<void> {
    await this.send(
      organisationId,
      null,
      'SAVERS_VERIFICATION_CHANGED',
      VERIFICATION_CHANGED_COPY,
      'savefulbusiness://savers/activation',
      {},
    );
  }

  async newOrder(n: NewOrderNotice): Promise<void> {
    await this.send(
      n.organisationId,
      n.siteId,
      'SAVERS_NEW_ORDER',
      newOrderCopy(n),
      `savefulbusiness://savers/orders/${n.orderId}`,
      {
        orderId: n.orderId,
        siteId: String(n.siteId),
      },
    );
  }

  async listingExpiring(n: ListingExpiringNotice): Promise<void> {
    await this.send(
      n.organisationId,
      n.siteId,
      'SAVERS_LISTING_EXPIRING',
      listingExpiringCopy(n),
      `savefulbusiness://savers/listings/${n.listingId}`,
      {
        listingId: n.listingId,
        siteId: String(n.siteId),
      },
    );
  }

  /** No deep link: the business app has none for the Collections screen yet; it routes on `data.type`. */
  async windowStarting(n: WindowStartingNotice): Promise<void> {
    await this.send(
      n.organisationId,
      n.siteId,
      'SAVERS_WINDOW_STARTING',
      windowStartingCopy(n),
      undefined,
      {
        siteId: String(n.siteId),
        windowStart: n.windowStart.toISOString(),
      },
    );
  }

  async orderCancelled(n: OrderCancelledNotice): Promise<void> {
    await this.send(n.organisationId, n.siteId, 'SAVERS_ORDER_CANCELLED', orderCancelledCopy(n), `savefulbusiness://savers/orders/${n.orderId}`, {
      orderId: n.orderId,
      siteId: String(n.siteId),
    });
  }

  async noShow(n: NoShowNotice): Promise<void> {
    await this.send(
      n.organisationId,
      n.siteId,
      'SAVERS_NO_SHOW',
      noShowCopy(n),
      `savefulbusiness://savers/orders/${n.orderId}`,
      {
        orderId: n.orderId,
        siteId: String(n.siteId),
      },
    );
  }

  async issueRaised(n: IssueRaisedNotice): Promise<void> {
    await this.send(n.organisationId, n.siteId, 'SAVERS_ISSUE_RAISED', issueRaisedCopy(n), `savefulbusiness://savers/issues/${n.issueId}`, {
      issueId: n.issueId,
      orderId: n.orderId,
      siteId: String(n.siteId),
    });
  }

  async payoutFailed(n: PayoutFailedNotice): Promise<void> {
    await this.send(
      n.organisationId,
      null,
      'SAVERS_PAYOUT_FAILED',
      payoutFailedCopy(n),
      'savefulbusiness://savers/activation',
      {},
    );
  }

  /** S14c: the same title and body by email, to active users who chose EMAIL or BOTH. One failed address never stops the rest. */
  private async email_(type: SaversBusinessNotificationType, userIds: number[], copy: { title: string; body: string }): Promise<void> {
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds }, isActive: true }, select: { email: true } });
    const text = `${copy.body}\n\nOpen the Saveful for Business app for details. You can change how you get these in Notification settings.`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;"><p>${escapeHtml(copy.body)}</p><p>Open the Saveful for Business app for details. You can change how you get these in Notification settings.</p></div>`;
    for (const address of new Set(users.map((u) => u.email).filter(Boolean))) {
      try {
        await this.email.sendSaversNotification({ to: address, subject: copy.title, text, html });
      } catch (err) {
        this.logger.warn(`Savers ${type} email to one user failed: ${(err as Error).message}`);
      }
    }
  }

  /** Org admins, plus (for a site event) the non-driver users with access to that site; each by their chosen channel. */
  private async send(
    organisationId: number,
    siteId: number | null,
    type: SaversBusinessNotificationType,
    copy: { title: string; body: string },
    deepLink: string | undefined,
    data: Record<string, string>,
  ): Promise<void> {
    try {
      const admins = await this.prisma.orgMemeberShip.findMany({
        where: {
          organisationId,
          OR: [
            { orgRole: { in: [OrgRole.SUPER_ADMIN, OrgRole.ORG_ADMIN] } },
            { enterpriseRole: EnterpriseRole.SUPER_ADMIN },
          ],
        },
        select: { userId: true },
      });
      const siteUsers =
        siteId === null
          ? []
          : await this.prisma.siteAccess.findMany({
              where: {
                siteId,
                organisationId,
                siteRole: { not: SiteRole.DRIVER },
              },
              select: { userId: true },
            });
      const recipients = [...new Set([...admins, ...siteUsers].map((u) => u.userId))];
      if (!recipients.length) return;
      // S14c (CONTRACT B.9): each user's channel for this type; no preference = push.
      const prefs = await this.prisma.businessNotificationPreference.findMany({
        where: { userId: { in: recipients }, type },
        select: { userId: true, channel: true },
      });
      const { push, email } = splitByChannel(recipients, prefs);
      if (push.length) {
        // Nobody with the app installed, or a push that fails, must not cost the others their email.
        try {
          await this.notifications.send({
            title: copy.title,
            body: copy.body,
            data: { type, organisationId: String(organisationId), ...data },
            deepLink,
            targetUserIds: push.map(String),
            targetApp: 'business',
            allowEmptyTargets: true,
          });
        } catch (err) {
          this.logger.error(`Savers ${type} push failed for org ${organisationId}: ${(err as Error).message}`);
        }
      }
      if (email.length) await this.email_(type, email, copy);
    } catch (err) {
      this.logger.error(
        `Savers ${type} notification failed for org ${organisationId}: ${(err as Error).message}`,
      );
    }
  }
}

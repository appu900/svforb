import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SellMoreNotice, SellMoreNoticeStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { NotificationTypesRegistry } from '../../marketplace-core/notifications/notification-types.registry';
import { sellMoreEnabled } from '../../marketplace-core/feature-switches';
import { SaversClock } from '../../savers/savers-clock';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { LOCKED_NOTICE_TYPES, NOTICE_KINDS, NOTICE_LABELS, SELL_MORE_NOTICE_TYPES, SellMoreNoticeType } from './notice-copy';
import { NoticePayload } from './notice.service';
import { Recipient, SellMoreRecipients } from './recipients.service';

const BATCH = 50;
/** While one worker sends, no other one picks the notice up. */
const LEASE_MS = 3 * MINUTE_MS;
/** Minutes until the next try after the 1st, 2nd… failure; then it is given up and logged. */
const BACKOFF = [1, 5, 15, 60, 180, 720];
/** News that is this old helps nobody (the switch was off, a long outage). Recalls are always sent. */
const TOO_OLD_MS = 3 * 24 * 60 * MINUTE_MS;

export type Channel = 'PUSH' | 'EMAIL' | 'BOTH' | 'OFF';
/** SPEC §12: by push and email unless switched off. */
export const DEFAULT_CHANNEL: Channel = 'BOTH';

/** Pure, for the table test: who gets push and who gets email. */
export function channels(type: SellMoreNoticeType, people: readonly Recipient[], prefs: ReadonlyMap<number, Channel>): { push: number[]; email: string[] } {
  const of = (id: number): Channel => (LOCKED_NOTICE_TYPES.includes(type) ? 'BOTH' : (prefs.get(id) ?? DEFAULT_CHANNEL));
  return {
    push: people.filter((p) => ['PUSH', 'BOTH'].includes(of(p.userId))).map((p) => p.userId),
    email: [...new Set(people.filter((p) => p.email && ['EMAIL', 'BOTH'].includes(of(p.userId))).map((p) => (p.email as string).toLowerCase()))],
  };
}

/** Sends the notices that services wrote with their changes. Each address and each push is remembered, so a retry repeats nothing. */
@Injectable()
export class SellMoreNoticeSender implements OnModuleInit {
  private readonly logger = new Logger(SellMoreNoticeSender.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly recipients: SellMoreRecipients,
    private readonly push: NotificationService,
    private readonly email: EmailQueueService,
    private readonly types: NotificationTypesRegistry,
    private readonly jobs: SellMoreJobRegistry,
    private readonly config: ConfigService,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'notices.send', everyMs: 10_000, run: () => this.sendDue() });
    this.types.register({
      group: 'SELL_MORE',
      typesFor: async (caller) => {
        if (!sellMoreEnabled() || caller.viewOnly) return [];
        const m = await this.prisma.orgMemeberShip.findUnique({ where: { userId_organisationId: { userId: caller.userId, organisationId: caller.organisationId } }, select: { canSell: true, canBuy: true } });
        const sell = caller.isHeadOffice || Boolean(m?.canSell);
        const buy = caller.isHeadOffice || Boolean(m?.canBuy);
        return SELL_MORE_NOTICE_TYPES.filter((t) => {
          const { audience } = NOTICE_KINDS[t];
          return audience === 'HEAD_OFFICE' ? caller.isHeadOffice : BOTH_SIDES.has(t) ? sell || buy : audience === 'SELLER' ? sell : buy;
        }).map((t) => ({ type: t, label: NOTICE_LABELS[t], locked: LOCKED_NOTICE_TYPES.includes(t), fallback: DEFAULT_CHANNEL }));
      },
    });
  }

  async sendDue(): Promise<void> {
    for (;;) {
      const ids = await this.claim();
      const rows = await this.prisma.sellMoreNotice.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
      // Recalls never wait behind other news.
      rows.sort((a, b) => Number(b.type === 'SELL_MORE_RECALL') - Number(a.type === 'SELL_MORE_RECALL'));
      for (const n of rows) await this.sendOne(n);
      if (ids.length < BATCH) return;
    }
  }

  private async claim(): Promise<number[]> {
    const now = this.clock.now();
    const rows = await this.prisma.$queryRaw<{ id: number }[]>`
      UPDATE "sell_more_notices" SET "attempts" = "attempts" + 1, "nextTryAt" = ${new Date(now.getTime() + LEASE_MS)}
      WHERE "id" IN (
        SELECT "id" FROM "sell_more_notices"
        WHERE "status" = 'PENDING'::"SellMoreNoticeStatus" AND "nextTryAt" <= ${now}
        ORDER BY ("type" = 'SELL_MORE_RECALL') DESC, "id" ASC LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING "id"`;
    return rows.map((r) => r.id);
  }

  private async sendOne(n: SellMoreNotice): Promise<void> {
    const payload = n.payload as unknown as NoticePayload;
    const type = n.type as SellMoreNoticeType;
    const now = this.clock.now();
    try {
      if (type !== 'SELL_MORE_RECALL' && now.getTime() - n.createdAt.getTime() > TOO_OLD_MS) {
        await this.finish(n.id, SellMoreNoticeStatus.FAILED);
        return;
      }
      const people = await this.recipients.find({ organisationId: n.organisationId, siteId: n.siteId, audience: payload.audience, userId: payload.userId });
      const prefs = await this.prisma.businessNotificationPreference.findMany({ where: { type, userId: { in: people.map((p) => p.userId) } }, select: { userId: true, channel: true } });
      const to = channels(type, people, new Map(prefs.map((p) => [p.userId, p.channel as Channel])));
      if (type === 'SELL_MORE_RECALL') to.email = await this.withContact(n.organisationId, to.email);

      let failed: Error | null = null;
      if (to.push.length && !n.pushedAt) {
        try {
          await this.push.send({
            title: payload.title,
            body: payload.body,
            data: { type, organisationId: String(n.organisationId), ...(payload.targetId ? { targetId: payload.targetId } : {}), ...(n.siteId ? { siteId: String(n.siteId) } : {}), deepLink: payload.deepLink },
            deepLink: payload.deepLink,
            targetUserIds: to.push.map(String),
            targetApp: 'business',
            priority: LOCKED_NOTICE_TYPES.includes(type) ? 'high' : 'normal',
            allowEmptyTargets: true,
          });
          await this.prisma.sellMoreNotice.update({ where: { id: n.id }, data: { pushedAt: now } });
        } catch (err) {
          failed = err as Error;
        }
      }
      // One address failing never stops the others.
      for (const address of to.email.filter((a) => !n.emailedTo.includes(a))) {
        try {
          await this.email.sendSaversNotification({ to: address, subject: payload.title, ...this.mail(payload, type) });
          await this.prisma.sellMoreNotice.update({ where: { id: n.id }, data: { emailedTo: { push: address } } });
        } catch (err) {
          failed = err as Error;
        }
      }
      if (failed) throw failed;
      await this.finish(n.id, SellMoreNoticeStatus.SENT);
    } catch (err) {
      const wait = BACKOFF[n.attempts - 1];
      this.logger[wait === undefined ? 'error' : 'warn'](`Sell More notice ${n.id} (${n.type}) failed, try ${n.attempts}: ${(err as Error).message}`);
      if (wait === undefined) await this.finish(n.id, SellMoreNoticeStatus.FAILED);
      else await this.prisma.sellMoreNotice.update({ where: { id: n.id }, data: { nextTryAt: new Date(now.getTime() + wait * MINUTE_MS) } });
    }
  }

  private async finish(id: number, status: SellMoreNoticeStatus): Promise<void> {
    await this.prisma.sellMoreNotice.update({ where: { id }, data: { status, sentAt: this.clock.now() } });
  }

  /** A recall also goes to the contact address of the business, in case nobody there reads the app. */
  private async withContact(organisationId: number, addresses: string[]): Promise<string[]> {
    const profile = await this.prisma.sellMoreProfile.findUnique({ where: { organisationId }, select: { contactEmail: true } });
    return [...new Set([...addresses, ...(profile?.contactEmail ? [profile.contactEmail.toLowerCase()] : [])])];
  }

  private mail(p: NoticePayload, type: SellMoreNoticeType): { text: string; html: string } {
    const portal = (this.config.get<string>('FRONTEND_URL') || 'https://enterprise.saveful.app').replace(/\/$/, '');
    const link = `${portal}${p.portalPath}`;
    const recall = type === 'SELL_MORE_RECALL';
    const foot = LOCKED_NOTICE_TYPES.includes(type) ? 'You always get this kind of message.' : 'You can change which messages you get under Notification settings.';
    const colour = recall ? '#B42318' : '#4B2176';
    return {
      text: `${p.body}\n\nOpen in Saveful: ${link}\n\n${foot}`,
      html:
        `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1F2937;">` +
        `<h2 style="color:${colour};font-size:20px;margin:0 0 12px;">${escapeHtml(p.title)}</h2>` +
        `<p style="font-size:16px;line-height:24px;white-space:pre-line;">${escapeHtml(p.body)}</p>` +
        `<p style="margin:24px 0;"><a href="${escapeHtml(link)}" style="background:${colour};color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block;">Open in Saveful</a></p>` +
        `<p style="font-size:13px;color:#6B7280;">${foot}</p></div>`,
    };
  }
}

/** Sent to whichever side didn't act. */
const BOTH_SIDES: ReadonlySet<SellMoreNoticeType> = new Set<SellMoreNoticeType>([
  'SELL_MORE_ORDER_EXPIRED', 'SELL_MORE_ORDER_CANCELLED', 'SELL_MORE_OFFER_COUNTERED', 'SELL_MORE_OFFER_ACCEPTED', 'SELL_MORE_OFFER_DECLINED', 'SELL_MORE_OFFER_EXPIRED', 'SELL_MORE_MESSAGE', 'SELL_MORE_DELIVERY_OVERDUE',
]);

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

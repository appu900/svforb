import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../infra/prisma/prisma.service';
import type { EmailQueueService } from '../../notifications/queues/email.queue.service';
import type { NotificationService } from '../../notifications/services/notification.service';
import { InsightsQuery } from '../insights/insights.query';
import { PushSaversBusinessNotifier, StatementReadyNotice } from './savers-business-notifier';

const notice: StatementReadyNotice = {
  organisationId: 7,
  statementId: 'cmstatement0000000000001',
  period: '2026-11',
  currency: 'AUD',
  netMinor: 2870,
  grossMinor: 4000,
  feesMinor: 150,
  commissionMinor: 680,
  refundsMinor: 300,
  donatedBySavefulMinor: 68,
  donationRecipientName: 'Thankful for <Farmers>',
  csv: '﻿date\n',
  filename: 'saveful-savers-statement-aud-2026-11-2026-11.csv',
};

function notifier(emails: string[], failing: Set<string>) {
  const sent: { to: string; html: string }[] = [];
  const prisma = {
    orgMemeberShip: { findMany: jest.fn().mockResolvedValue(emails.map((email) => ({ user: { email } }))) },
  } as unknown as PrismaService;
  const email = {
    sendSaversStatement: jest.fn((p: { to: string; html: string }) => {
      if (failing.has(p.to)) return Promise.reject(new Error('SMTP 451'));
      sent.push(p);
      return Promise.resolve();
    }),
  } as unknown as EmailQueueService;
  return { n: new PushSaversBusinessNotifier(prisma, {} as NotificationService, email), sent, prisma };
}

describe('S13 statement email delivery', () => {
  beforeAll(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));

  it('a partial failure reports who got it; the retry emails only the rest', async () => {
    const failing = new Set(['b@x.test']);
    const { n, sent } = notifier(['a@x.test', 'b@x.test'], failing);
    expect(await n.statementReady(notice, [])).toEqual({ sentTo: ['a@x.test'], complete: false });
    failing.clear();
    expect(await n.statementReady(notice, ['A@x.test'])).toEqual({ sentTo: ['b@x.test'], complete: true });
    expect(sent.map((s) => s.to)).toEqual(['a@x.test', 'b@x.test']);
  });

  it('only active admins are asked for, HTML is escaped, nobody left = complete', async () => {
    const { n, sent, prisma } = notifier(['a@x.test'], new Set());
    await n.statementReady(notice, []);
    expect((prisma.orgMemeberShip.findMany as jest.Mock).mock.calls[0][0].where).toMatchObject({ organisationId: 7, user: { isActive: true } });
    expect(sent[0].html).toContain('Thankful for &lt;Farmers&gt;');
    expect(await n.statementReady(notice, ['a@x.test'])).toEqual({ sentTo: [], complete: true });
  });
});

describe('InsightsQuery read cap', () => {
  it(`never runs more than ${InsightsQuery.MAX_CONCURRENT_READS} reads at once, and runs them all`, async () => {
    let running = 0;
    let peak = 0;
    const prisma = {
      $executeRaw: jest.fn(() => 'set'),
      $queryRaw: jest.fn(() => 'query'),
      $transaction: jest.fn(async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return [null, null, [{ ok: 1 }]];
      }),
    } as unknown as PrismaService;
    const q = new InsightsQuery(prisma) as unknown as { raw: (s: TemplateStringsArray) => Promise<unknown> };
    const strings = Object.assign(['SELECT 1'], { raw: ['SELECT 1'] }) as unknown as TemplateStringsArray;
    const results = await Promise.all(Array.from({ length: 25 }, () => q.raw(strings)));
    expect(results).toHaveLength(25);
    expect(peak).toBe(InsightsQuery.MAX_CONCURRENT_READS);
  });
});

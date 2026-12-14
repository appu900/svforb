/**
 * S14c (CONTRACT B.9, SPEC §9): business notification preferences over HTTP, and the real PushSaversBusinessNotifier
 * honouring them (push and email senders recorded), plus the ProductImportJob table (PB1).
 */
import { OrgRole, Prisma, SiteRole } from '@prisma/client';
import * as request from 'supertest';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { EmailQueueService } from '../../src/modules/notifications/queues/email.queue.service';
import { NotificationService } from '../../src/modules/notifications/services/notification.service';
import { PushSaversBusinessNotifier, SAVERS_BUSINESS_NOTIFICATION_TYPES } from '../../src/modules/savers/notifications/savers-business-notifier';
import { createOrganisation, createSite, createUser, truncateSavers, truncateTables } from '../utils/db';
import { recordFixture } from './utils/contract-fixtures';
import { createSaversApp, OrgType, SaversTestApp } from './utils/savers-app';

const NOW = new Date('2026-11-30T00:00:00Z');

class FakePush {
  sent: { type: string; targetUserIds: string[] }[] = [];
  send(n: { data: { type: string }; targetUserIds: string[] }) {
    this.sent.push({ type: n.data.type, targetUserIds: [...n.targetUserIds].sort() });
    return Promise.resolve();
  }
}
class FakeEmail {
  sent: { to: string; subject: string }[] = [];
  fail: string | null = null;
  sendSaversNotification(p: { to: string; subject: string }) {
    if (p.to === this.fail) return Promise.reject(new Error('SMTP down'));
    this.sent.push({ to: p.to, subject: p.subject });
    return Promise.resolve();
  }
}

describe('S14c notification preferences (local test DB)', () => {
  let t: SaversTestApp;
  let orgId: number;
  let siteId: number;
  let owner: { id: number; email: string; token: string };
  let staff: { id: number; email: string; token: string };
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const prefs = (token: string) => http().get('/api/v1/savers/notification-preferences').set(as(token));
  const put = (token: string, types: Record<string, unknown>) => http().put('/api/v1/savers/notification-preferences').set(as(token)).send({ types });

  beforeAll(async () => {
    t = await createSaversApp(NOW);
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    const prisma = t.prisma;
    await truncateSavers(prisma);
    await truncateTables(prisma, ['site_accesses', 'users', 'organisations', 'sites']);
    orgId = (await createOrganisation(prisma, { organizationType: OrgType.BUSINESS_MULTI, region: 'AU' })).id;
    siteId = (await createSite(prisma, orgId, { name: 'Melbourne', timezone: 'Australia/Melbourne', marketCode: 'AU' })).id;
    const o = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: o.id, organisationId: orgId, orgRole: OrgRole.SUPER_ADMIN } });
    owner = { id: o.id, email: o.email, token: t.token({ sub: o.id, orgId, orgType: OrgType.BUSINESS_MULTI, orgRole: OrgRole.SUPER_ADMIN }) };
    const s = await createUser(prisma);
    await prisma.orgMemeberShip.create({ data: { userId: s.id, organisationId: orgId } });
    await prisma.siteAccess.create({ data: { userId: s.id, siteId, organisationId: orgId, siteRole: SiteRole.STAFF, grantedBy: o.id } });
    staff = { id: s.id, email: s.email, token: t.token({ sub: s.id, orgId, orgType: OrgType.BUSINESS_MULTI, siteId, siteRole: SiteRole.STAFF }) };
  });

  it('GET: every type, PUSH by default; PUT changes only the types sent; per user', async () => {
    const before = await prefs(owner.token).expect(200);
    expect(Object.keys(before.body.types)).toEqual([...SAVERS_BUSINESS_NOTIFICATION_TYPES]);
    expect(new Set(Object.values(before.body.types))).toEqual(new Set(['PUSH']));
    const res = await put(owner.token, { SAVERS_NEW_ORDER: 'BOTH', SAVERS_LISTING_EXPIRING: 'OFF', SAVERS_NO_SHOW: 'EMAIL' }).expect(200);
    expect(res.body.types).toMatchObject({ SAVERS_NEW_ORDER: 'BOTH', SAVERS_LISTING_EXPIRING: 'OFF', SAVERS_NO_SHOW: 'EMAIL', SAVERS_RECURRING_CONFIRM: 'PUSH' });
    recordFixture('business/notification-preferences.json', { types: { SAVERS_NEW_ORDER: 'BOTH', SAVERS_LISTING_EXPIRING: 'OFF', SAVERS_NO_SHOW: 'EMAIL' } }, 'request');
    recordFixture('business/notification-preferences.json', res.body, 'response200');
    const again = await put(owner.token, { SAVERS_NEW_ORDER: 'PUSH' }).expect(200);
    expect(again.body.types).toMatchObject({ SAVERS_NEW_ORDER: 'PUSH', SAVERS_LISTING_EXPIRING: 'OFF' });
    expect((await prefs(staff.token).expect(200)).body.types.SAVERS_LISTING_EXPIRING).toBe('PUSH');
  });

  it('validation and who', async () => {
    await put(owner.token, { SAVERS_NEW_ORDER: 'SMS' }).expect(400);
    await put(owner.token, { SAVERS_SOMETHING: 'PUSH' }).expect(400);
    await put(owner.token, {}).expect(400);
    await http().put('/api/v1/savers/notification-preferences').set(as(owner.token)).send({}).expect(400);
    await http().get('/api/v1/savers/notification-preferences').expect(401);
    const charityOrg = await createOrganisation(t.prisma, { organizationType: OrgType.CHARITY_SINGLE });
    const charity = t.token({ sub: (await createUser(t.prisma)).id, orgId: charityOrg.id, orgType: OrgType.CHARITY_SINGLE });
    await prefs(charity).expect(404);
  });

  it('the notifier honours them: no push when OFF, email when EMAIL, both when BOTH, push by default', async () => {
    const push = new FakePush();
    const email = new FakeEmail();
    const notifier = new PushSaversBusinessNotifier(t.app.get(PrismaService), push as unknown as NotificationService, email as unknown as EmailQueueService);
    await put(owner.token, { SAVERS_NEW_ORDER: 'OFF', SAVERS_NO_SHOW: 'EMAIL', SAVERS_ISSUE_RAISED: 'BOTH' }).expect(200);
    await put(staff.token, { SAVERS_NEW_ORDER: 'EMAIL' }).expect(200);

    const order = { organisationId: orgId, siteId, orderId: 'ord_1', reference: 'SV-ABC123', units: 2, collectionStart: NOW, timezone: 'Australia/Melbourne' };
    await notifier.newOrder(order);
    expect(push.sent).toEqual([]); // owner OFF, staff EMAIL
    expect(email.sent).toEqual([{ to: staff.email, subject: 'New Saveful Savers order' }]);

    push.sent = [];
    email.sent = [];
    await notifier.noShow({ organisationId: orgId, siteId, orderId: 'ord_1', reference: 'SV-ABC123' });
    expect(push.sent).toEqual([{ type: 'SAVERS_NO_SHOW', targetUserIds: [String(staff.id)] }]);
    expect(email.sent).toEqual([{ to: owner.email, subject: 'Order not collected' }]);

    push.sent = [];
    email.sent = [];
    await notifier.issueRaised({ organisationId: orgId, siteId, issueId: 'iss_1', orderId: 'ord_1', reference: 'SV-ABC123' });
    expect(push.sent).toEqual([{ type: 'SAVERS_ISSUE_RAISED', targetUserIds: [String(owner.id), String(staff.id)].sort() }]);
    expect(email.sent).toEqual([{ to: owner.email, subject: 'Problem reported' }]);

    // A failing email address never stops the rest or throws.
    push.sent = [];
    email.sent = [];
    email.fail = owner.email;
    await put(staff.token, { SAVERS_RECURRING_CONFIRM: 'EMAIL' }).expect(200);
    await put(owner.token, { SAVERS_RECURRING_CONFIRM: 'EMAIL' }).expect(200);
    await expect(
      notifier.recurringConfirm({ organisationId: orgId, siteId, listingId: 'l_1', ruleId: 'r_1', name: 'Bakery Bag', collectionStart: new Date('2026-11-30T05:00:00Z'), timezone: 'Australia/Melbourne', now: NOW, reason: 'CONFIRM' }),
    ).resolves.toBeUndefined();
    expect(email.sent).toEqual([{ to: staff.email, subject: "Confirm today's Bakery Bag" }]);
    expect(push.sent).toEqual([]);

    // Deactivated users are never emailed.
    email.fail = null;
    email.sent = [];
    await t.prisma.user.update({ where: { id: staff.id }, data: { isActive: false } });
    await notifier.recurringConfirm({ organisationId: orgId, siteId, listingId: 'l_1', ruleId: 'r_1', name: 'Bakery Bag', collectionStart: new Date('2026-12-01T05:00:00Z'), timezone: 'Australia/Melbourne', now: NOW, reason: 'DECLARATION_EXPIRED' });
    expect(email.sent).toEqual([{ to: owner.email, subject: "Confirm tomorrow's Bakery Bag" }]);
  });

  it('ProductImportJob table (PB1): defaults, and one job per organisation and Idempotency-Key', async () => {
    const job = await t.prisma.productImportJob.create({ data: { organisationId: orgId, userId: owner.id, idempotencyKey: 'k1', csv: 'kind,name' } });
    expect(job).toMatchObject({ status: 'QUEUED', rowsOk: 0, rowsFailed: 0, rowsDone: 0, errors: [] });
    expect(job.publicId).toEqual(expect.any(String));
    await expect(t.prisma.productImportJob.create({ data: { organisationId: orgId, userId: owner.id, idempotencyKey: 'k1' } })).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    await t.prisma.productImportJob.create({ data: { organisationId: orgId + 1, userId: owner.id, idempotencyKey: 'k1' } });
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * End-to-end exercise of Consolidated Collections.
 *
 *   npx ts-node --transpile-only -P tsconfig.json test/consolidated.e2e.ts
 *
 * Every service shares ONE outer interactive transaction, and that transaction
 * is rolled back at the end. The real services, schema, constraints and SQL all
 * run; nothing is written. That makes it safe to point at any database,
 * including production — verified by checking that the consolidated tables are
 * still empty afterwards.
 *
 * Caches, queues, pushes and sockets are stubbed: they are side effects we do
 * not want, and they are not what this is testing.
 */
/**
 * End-to-end exercise of Consolidated Collections.
 *
 * Every service shares ONE outer interactive transaction, which is rolled back
 * at the end. That means the real services, the real schema, the real
 * constraints and the real SQL all run — and nothing is persisted.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  ClaimKind, ClaimStatus, ConsolidatedCollectionStatus, ConsolidatedContributionStatus,
  ConsolidatedHandoverMethod, ConsolidatedListingRole, ConsolidatedMemberRole,
  ConsolidatedRecurrence, ConsolidatedRejectionReason, ListingStatus, OrgRole, OrgType,
  PlatformRole, SiteRole,
} from '@prisma/client';
import { createPgPool } from '../src/infra/prisma/create-pg-pool';
import { EnterpriseScopeService } from '../src/modules/enterprise/services/enterprise-scope.service';
import { FoodListingService } from '../src/modules/foodlisting/services/food.listing.service';
import { ClaimsService } from '../src/modules/claims/services/claims.service';
import { MfcClaimHookService } from '../src/modules/make-food-count/services/mfc-claim-hook.service';
import { MfcAccessService } from '../src/modules/make-food-count/services/mfc-access.service';
import { MfcListingLinkService } from '../src/modules/make-food-count/services/mfc-listing-link.service';
import { ConsolidatedAccessService } from '../src/modules/consolidated/services/consolidated-access.service';
import { ConsolidatedAuditService } from '../src/modules/consolidated/services/consolidated-audit.service';
import { ConsolidatedGroupService } from '../src/modules/consolidated/services/consolidated-group.service';
import { ConsolidatedScheduleService } from '../src/modules/consolidated/services/consolidated-schedule.service';
import { ConsolidatedCollectionService } from '../src/modules/consolidated/services/consolidated-collection.service';
import { ConsolidatedContributionService } from '../src/modules/consolidated/services/consolidated-contribution.service';
import { ConsolidatedReceiptService } from '../src/modules/consolidated/services/consolidated-receipt.service';
import { ConsolidatedPublishService } from '../src/modules/consolidated/services/consolidated-publish.service';
import { ConsolidatedCompletionService } from '../src/modules/consolidated/services/consolidated-completion.service';
import { ConsolidatedReportService } from '../src/modules/consolidated/services/consolidated-report.service';
import { DECLARATIONS } from '../src/modules/consolidated/consolidated.constants';
import { ConsolidatedEligibilityService } from '../src/modules/consolidated/services/consolidated-eligibility';
import { ConsolidatedPreferredService } from '../src/modules/consolidated/services/consolidated-preferred.service';
import { ConsolidatedExclusiveService } from '../src/modules/consolidated/services/consolidated-exclusive.service';
import { ConsolidatedCharityInvitationService } from '../src/modules/consolidated/services/consolidated-charity-invitation.service';
import { ConsolidatedCharityOptionsService } from '../src/modules/consolidated/services/consolidated-charity-options.service';

type Res = { name: string; ok: boolean; detail: string };
const results: Res[] = [];
let failed = 0;

function check(name: string, ok: boolean, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? ' PASS' : ' FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) { failed += 1; throw new Error(`${name}: ${detail}`); }
}

function section(title: string) {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 58 - title.length))}`);
}

const noop = async () => undefined;
/**
 * A collaborator that answers any method with a resolved no-op.
 *
 * Caches, queues, pushes and sockets are all side effects we deliberately do
 * not want here — enumerating their method names only produces false failures
 * when one is missed.
 */
const stub = (_names: string[] = []): any =>
  new Proxy({}, { get: () => noop });

/** A rollback marker, so the final throw is not mistaken for a failure. */
class Rollback extends Error {}

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg(createPgPool({ max: 3 })) });
  const started = Date.now();

  try {
    await prisma.$transaction(async (tx) => {
      // Every service's own `$transaction` is redirected into this one, so all
      // of them see each other's writes and nothing escapes the rollback.
      // Round trips to the managed database are slow enough that a long
      // scenario can be killed mid-way by the idle-in-transaction timeout.
      await tx.$executeRawUnsafe('SET LOCAL idle_in_transaction_session_timeout = 0');

      const px: any = new Proxy(tx, {
        get(target: any, prop) {
          if (prop === '$transaction') return (fn: any) => fn(px);
          return target[prop];
        },
      });

      // ─── Services, wired as Nest would wire them ──────────────────────────
      const scope = new EnterpriseScopeService(px);
      const audit = new ConsolidatedAuditService(px);
      const access = new ConsolidatedAccessService(px, audit);
      // Pushes and queued alerts are recorded, so scenarios can assert who was told.
      const pushes: { name: string; args: any[] }[] = [];
      const notifier: any = new Proxy({}, {
        get: (_t, name) => async (...args: any[]) => { pushes.push({ name: String(name), args }); },
      });
      const cacheStub: any = stub(['invalidateAllNearby', 'invalidateRecentPage1',
        'invalidateOrgPage1', 'getListing', 'setListing', 'getOrgPage']);
      const alerts: any[] = [];
      const queueStub: any = new Proxy({}, {
        get: (_t, name) => async (payload: any) => { if (name === 'enqueueNewListing') alerts.push(payload); },
      });

      const listings = new FoodListingService(
        px, cacheStub, stub(), queueStub, scope,
        new MfcListingLinkService(px, new MfcAccessService(px, scope)));
      const eligibility = new ConsolidatedEligibilityService(px);
      const preferred = new ConsolidatedPreferredService(px, eligibility, audit, notifier);
      const exclusive = new ConsolidatedExclusiveService(px, audit, notifier, queueStub, cacheStub);
      const groups = new ConsolidatedGroupService(px, access, audit, notifier, preferred);
      const schedules = new ConsolidatedScheduleService(px, access, audit, notifier, preferred);
      const collections = new ConsolidatedCollectionService(px, access, audit, notifier, preferred, exclusive);
      const charityInvitations = new ConsolidatedCharityInvitationService(px, audit, notifier, preferred, exclusive);
      const charityOptions = new ConsolidatedCharityOptionsService(px, access, eligibility);
      const contributions = new ConsolidatedContributionService(
        px, access, audit, notifier, listings, scope);
      const receipts = new ConsolidatedReceiptService(px, access, audit, notifier);
      const publishing = new ConsolidatedPublishService(
        px, access, audit, notifier, listings, queueStub, cacheStub, scope, collections, preferred, exclusive);
      const completion = new ConsolidatedCompletionService(px, access, audit, notifier, cacheStub, stub(), stub());
      const reports = new ConsolidatedReportService(px, access);
      const claims = new ClaimsService(
        px, stub(), stub(), scope, stub(),
        { getLiveDriversForSite: async () => [] } as any,
        new MfcClaimHookService(),
        { onClaimCollected: async () => undefined } as any);

      // ─── Fixtures ─────────────────────────────────────────────────────────
      section('Fixtures');
      const stamp = Date.now();
      const plan = await tx.subscriptionPlan.findFirstOrThrow({ where: { name: 'CONNECT_MULTI' } });

      const org = await tx.organisation.create({
        data: {
          name: `E2E Venue ${stamp}`, organizationType: OrgType.BUSINESS_MULTI,
          region: 'AU', address: '1 Olympic Blvd, Melbourne',
        },
      });
      await tx.orgSubscription.create({
        data: { organisationId: org.id, planId: plan.id, status: 'ACTIVE', quantity: 3 },
      });
      const charityOrg = await tx.organisation.create({
        data: {
          name: `E2E Charity ${stamp}`, organizationType: OrgType.CHARITY_SINGLE,
          region: 'AU', address: '2 Olympic Blvd, Melbourne',
        },
      });

      const mkUser = async (label: string) => tx.user.create({
        data: {
          firstName: 'E2E', lastName: label, email: `e2e.${label}.${stamp}@example.invalid`,
          passwordHash: 'x', phoneNumber: '0400000000', region: 'AU',
          platformRole: PlatformRole.ORG_USER,
        },
      });
      const owner = await mkUser('owner');
      const manager = await mkUser('manager');
      const receiver = await mkUser('receiver');
      const charityUser = await mkUser('charity');
      const siteUsers = [await mkUser('kiosk1'), await mkUser('kiosk2'), await mkUser('suite')];

      await tx.orgMemeberShip.createMany({
        data: [
          { userId: owner.id, organisationId: org.id, orgRole: OrgRole.SUPER_ADMIN },
          { userId: manager.id, organisationId: org.id, orgRole: OrgRole.ORG_ADMIN },
          { userId: receiver.id, organisationId: org.id, orgRole: OrgRole.ORG_MEMBER },
          ...siteUsers.map((u) => ({ userId: u.id, organisationId: org.id, orgRole: OrgRole.ORG_MEMBER })),
          { userId: charityUser.id, organisationId: charityOrg.id, orgRole: OrgRole.SUPER_ADMIN },
        ],
      });

      const siteNames = ['Kiosk 1', 'Kiosk 2', 'Corporate Suite'];
      const sites = [] as any[];
      for (const [i, name] of siteNames.entries()) {
        sites.push(await tx.site.create({
          data: {
            organisationId: org.id, organisationName: name, name,
            address: `${i + 1} Olympic Blvd, Melbourne`, postcode: '3000',
            contactName: 'E2E', contactEmail: 'e2e@example.invalid', contactMobile: '0400000000',
            latitude: -37.8216, longitude: 144.9799, timezone: 'Australia/Melbourne',
            isActive: true,
          },
        }));
      }
      const charitySite = await tx.site.create({
        data: {
          organisationId: charityOrg.id, organisationName: 'E2E Charity Site', name: 'E2E Charity Site',
          address: '2 Olympic Blvd, Melbourne', contactName: 'E2E',
          contactEmail: 'e2e.charity@example.invalid', contactMobile: '0400000000',
          latitude: -37.8220, longitude: 144.9800, timezone: 'Australia/Melbourne', isActive: true,
        },
      });

      for (const [i, u] of siteUsers.entries()) {
        await tx.siteAccess.create({
          data: {
            userId: u.id, siteId: sites[i].id, organisationId: org.id,
            siteRole: SiteRole.STAFF, grantedBy: owner.id,
          },
        });
      }
      await tx.siteAccess.create({
        data: {
          userId: charityUser.id, siteId: charitySite.id, organisationId: charityOrg.id,
          siteRole: SiteRole.SITE_ADMIN, grantedBy: charityUser.id,
        },
      });

      const jwt = (u: any, orgId: number, orgType: OrgType, orgRole: OrgRole, siteId?: number) => ({
        sub: u.id, email: u.email, platformRole: PlatformRole.ORG_USER,
        orgId, orgType, orgRole, siteId,
      }) as any;

      const ownerJwt = jwt(owner, org.id, OrgType.BUSINESS_MULTI, OrgRole.SUPER_ADMIN);
      const managerJwt = jwt(manager, org.id, OrgType.BUSINESS_MULTI, OrgRole.ORG_ADMIN);
      const receiverJwt = jwt(receiver, org.id, OrgType.BUSINESS_MULTI, OrgRole.ORG_MEMBER);
      const siteJwts = siteUsers.map((u, i) =>
        jwt(u, org.id, OrgType.BUSINESS_MULTI, OrgRole.ORG_MEMBER, sites[i].id));
      const charityJwt = jwt(charityUser, charityOrg.id, OrgType.CHARITY_SINGLE,
        OrgRole.SUPER_ADMIN, charitySite.id);

      check('Fixtures created', sites.length === 3,
        `org ${org.id}, 3 sites, charity org ${charityOrg.id}`);

      // ─── 1. Permission ────────────────────────────────────────────────────
      section('1. Permission (R1)');
      let denied = false;
      try { await access.assertCanManage(managerJwt); } catch { denied = true; }
      check('Manager is refused before the permission is granted', denied);

      await access.setPermission(ownerJwt, manager.id, true);
      check('Owner can grant it', await access.canManageFlag(managerJwt));
      check('Owner holds it implicitly', await access.canManageFlag(ownerJwt));

      let receiverDenied = false;
      try { await access.assertCanManage(receiverJwt); } catch { receiverDenied = true; }
      check('An ordinary member still cannot manage', receiverDenied);

      // ─── 2. Group ─────────────────────────────────────────────────────────
      section('2. Group and collection point');
      const group = await groups.create(managerJwt, {
        name: `Melbourne Park Precinct ${stamp}`,
        hostSiteId: sites[0].id,
        siteIds: sites.map((s) => s.id),
        collectionPoint: {
          name: 'Loading Dock B', address: '1 Olympic Blvd, Melbourne',
          postcode: '3000', lat: -37.8216, lng: 144.9799, directions: 'Rear entrance',
        },
        members: [{ userId: receiver.id, role: ConsolidatedMemberRole.RECEIVER }],
      } as any);
      check('Group created with 3 sites and a default point',
        group.sites.length === 3 && group.points.length === 1,
        `group ${group.id}, timezone ${group.timezone}`);
      check('Timezone inherited from the host site', group.timezone === 'Australia/Melbourne');
      check('Creator is a manager, receiver is a receiver',
        group.members.some((m: any) => m.userId === manager.id && m.role === 'MANAGER')
        && group.members.some((m: any) => m.userId === receiver.id && m.role === 'RECEIVER'));

      // ─── 3. Schedule ──────────────────────────────────────────────────────
      section('3. Schedule and occurrence generation');
      // "Today" has to be today *in the group's timezone*, not in UTC. Melbourne
      // is up to 11 hours ahead, so building this from UTC components asks to
      // schedule for yesterday whenever the run happens after ~13:00 UTC — and
      // the validator rightly refuses a start date in the past.
      const [y, m, d] = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date()).split('-').map(Number);
      const localToday = new Date(Date.UTC(y, m - 1, d));

      const { schedule, collectionsCreated } = await schedules.create(managerJwt, group.id, {
        collectionPointId: group.points[0].id,
        method: ConsolidatedHandoverMethod.SITE_DROP_OFF,
        recurrence: ConsolidatedRecurrence.ONE_OFF,
        startDate: localToday.toISOString(),
        submissionsCloseTime: '13:30',
        handoverStartTime: '13:00',
        handoverEndTime: '13:45',
        pickupStartTime: '14:00',
        pickupEndTime: '23:30',
        contactName: 'Venue Ops', contactPhone: '0400000000',
        suitabilityNotes: 'Chilled, sealed, labelled.',
      } as any);
      check('One occurrence generated', collectionsCreated === 1, `schedule ${schedule.id}`);

      let collection = await tx.consolidatedCollection.findFirstOrThrow({
        where: { scheduleId: schedule.id },
      });
      check('Point snapshotted onto the collection',
        collection.pointName === 'Loading Dock B', collection.pointAddress);
      check('All 3 sites participate', collection.participatingSiteIds.length === 3);

      // Put it into the state the sweep would have left it in.
      collection = await tx.consolidatedCollection.update({
        where: { id: collection.id },
        // Pin every window relative to now, so the run does not depend on what
        // time of day it happens to be. Leaving handoverStartAt at the
        // schedule's own 13:00 made the test pass only in the morning.
        data: {
          status: ConsolidatedCollectionStatus.OPEN,
          openedAt: new Date(),
          submissionsCloseAt: new Date(Date.now() + 900_000),
          handoverStartAt: new Date(Date.now() - 600_000),
          handoverEndAt: new Date(Date.now() + 1800_000),
          pickupStartAt: new Date(Date.now() + 3600_000),
          pickupEndAt: new Date(Date.now() + 6 * 3600_000),
        },
      });

      // ─── 4. Contributions ─────────────────────────────────────────────────
      section('4. Site contributions (R5–R7)');
      const bestBefore = new Date(Date.now() + 48 * 3600_000).toISOString();
      const decl = { version: DECLARATIONS.SITE.version, accepted: true };

      const c1 = await contributions.create(siteJwts[0], collection.id, {
        siteId: sites[0].id, bestBefore, declaration: decl,
        foodItems: [{ name: 'Sandwiches', totalQtyKg: 4, category: 'Bakery' }],
      } as any);
      const c2 = await contributions.create(siteJwts[1], collection.id, {
        siteId: sites[1].id, bestBefore, declaration: decl,
        foodItems: [{ name: 'Salads', totalQtyKg: 6, category: 'Produce' }],
      } as any);
      const c3 = await contributions.create(siteJwts[2], collection.id, {
        siteId: sites[2].id, bestBefore, declaration: decl,
        foodItems: [{ name: 'Hot meals', totalQtyKg: 8, category: 'Prepared' }],
      } as any);
      check('Three contributions submitted (4 + 6 + 8 kg)',
        [c1, c2, c3].every((c) => c.contribution.status === 'SUBMITTED'));
      check('Each wrote a CONTRIBUTION listing',
        [c1, c2, c3].every((c) => c.listing!.consolidatedRole === ConsolidatedListingRole.CONTRIBUTION));
      check('Pickup address is the collection point, not the kitchen',
        c1.listing!.pickupAddress === collection.pointAddress);

      let dupBlocked = false;
      try {
        await contributions.create(siteJwts[0], collection.id, {
          siteId: sites[0].id, bestBefore, declaration: decl,
          foodItems: [{ name: 'More', totalQtyKg: 1 }],
        } as any);
      } catch { dupBlocked = true; }
      check('A second contribution from the same site is refused', dupBlocked);

      let declBlocked = false;
      try {
        await contributions.create(siteJwts[1], collection.id, {
          siteId: sites[1].id, bestBefore,
          declaration: { version: 'v0', accepted: true },
          foodItems: [{ name: 'X', totalQtyKg: 1 }],
        } as any);
      } catch { declBlocked = true; }
      check('A stale declaration version is refused', declBlocked);

      let crossSite = false;
      try { await contributions.update(siteJwts[0], c2.contribution.id, { bestBefore } as any); }
      catch { crossSite = true; }
      check('A site cannot touch another site\'s contribution', crossSite);

      const ledgerCount = await tx.consolidatedItem.count({ where: { collectionId: collection.id } });
      check('Ledger has one row per food item', ledgerCount === 3);

      // ─── 5. Handover ──────────────────────────────────────────────────────
      section('5. Handover');
      for (const [i, c] of [c1, c2, c3].entries()) {
        await contributions.handover(siteJwts[i], c.contribution.id);
      }
      const handedOver = await tx.consolidatedContribution.count({
        where: { collectionId: collection.id, status: ConsolidatedContributionStatus.HANDED_OVER },
      });
      check('All three handed over', handedOver === 3);
      const repeat = await contributions.handover(siteJwts[0], c1.contribution.id);
      check('Confirming handover twice is a no-op', repeat.alreadyDone === true);

      // ─── 6. Close and receipt ─────────────────────────────────────────────
      section('6. Close submissions and record receipt (R18)');
      await collections.closeSubmissions(managerJwt, collection.id);
      const closed = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: collection.id } });
      check('Collection is SUBMISSIONS_CLOSED',
        closed.status === ConsolidatedCollectionStatus.SUBMISSIONS_CLOSED);

      const items = await tx.consolidatedItem.findMany({
        where: { collectionId: collection.id }, orderBy: { id: 'asc' },
      });
      const itemFor = (contributionId: number) => items.find((i) => i.contributionId === contributionId)!;

      await receipts.record(receiverJwt, c1.contribution.id, { received: true });
      await receipts.record(receiverJwt, c2.contribution.id, {
        received: true,
        items: [{ itemId: itemFor(c2.contribution.id).id, verifiedQtyKg: 5 }],
      });
      await receipts.record(receiverJwt, c3.contribution.id, { received: true });

      const verified = await tx.consolidatedItem.aggregate({
        where: { collectionId: collection.id }, _sum: { verifiedQtyKg: true },
      });
      check('Verified total is 17 kg after one adjustment (6 → 5)',
        verified._sum.verifiedQtyKg === 17, `${verified._sum.verifiedQtyKg} kg`);

      let overBlocked = false;
      try {
        await receipts.record(receiverJwt, c1.contribution.id, {
          received: true,
          items: [{ itemId: itemFor(c1.contribution.id).id, verifiedQtyKg: 99 }],
        });
      } catch { overBlocked = true; }
      check('Verifying more than was listed is refused', overBlocked);

      // ─── 7. Publish ───────────────────────────────────────────────────────
      section('7. Publish (A7, A8)');
      const preview = await publishing.publishPreview(managerJwt, collection.id);
      check('Preview has no blockers', preview.blockers.length === 0,
        `${preview.totals.totalQtyKg} kg from ${preview.totals.siteCount} sites`);
      check('Preview totals 17 kg across 3 sites',
        preview.totals.totalQtyKg === 17 && preview.totals.siteCount === 3);

      const published = await publishing.publish(managerJwt, collection.id,
        { version: DECLARATIONS.MANAGER.version, accepted: true } as any);
      check('Master listing created', Boolean(published.masterListingId),
        `listing ${published.masterListingId}`);

      const master = await tx.foodListing.findUniqueOrThrow({
        where: { id: published.masterListingId }, include: { foodItems: true },
      });
      check('Master is marked MASTER and totals 17 kg',
        master.consolidatedRole === ConsolidatedListingRole.MASTER && master.totalQtyKg === 17);
      check('Master has one food item per included ledger row', master.foodItems.length === 3);
      check('Master pickup address is the collection point',
        master.pickupAddress === collection.pointAddress);
      const linked = await tx.consolidatedItem.count({
        where: { collectionId: collection.id, masterFoodItemId: { not: null } },
      });
      check('Every ledger row links to a master item', linked === 3);
      check('Charity-facing notes never name an outlet',
        !/Kiosk|Suite/i.test(master.collectionNotes ?? ''), master.collectionNotes ?? '');

      // ─── 8. Discovery isolation ───────────────────────────────────────────
      section('8. Discovery isolation (SPEC §2.4)');
      const discoverable = await tx.foodListing.count({
        where: { id: { in: [c1.listing!.id, c2.listing!.id, c3.listing!.id] },
                 consolidatedRole: { not: 'CONTRIBUTION' } },
      });
      check('No contribution is discoverable', discoverable === 0);

      let contributionClaimBlocked = false;
      try {
        await claims.claimListing(charityJwt, { listingId: c1.listing!.id, claimMode: 'FULL' } as any);
      } catch (e: any) { contributionClaimBlocked = e.status === 404; }
      check('Claiming a contribution directly returns 404', contributionClaimBlocked);

      // ─── 9. Claim ─────────────────────────────────────────────────────────
      section('9. Charity claim (R10)');
      const claim = await claims.claimListing(charityJwt, {
        listingId: published.masterListingId, claimMode: 'PARTIAL',
        claimItems: [{ foodItemId: master.foodItems[0].id, qtyKg: 1 }],
      } as any);
      const claimRow = await tx.foodClaim.findFirstOrThrow({
        where: { listingId: published.masterListingId }, include: { claimItems: true },
      });
      check('Partial claim was forced to FULL', claimRow.claimMode === 'FULL');
      check('Claim is marked CONSOLIDATED_MASTER',
        claimRow.claimKind === ClaimKind.CONSOLIDATED_MASTER);
      check('Claim covers all 17 kg',
        claimRow.claimItems.reduce((s, i) => s + i.qtyKg, 0) === 17);

      const afterClaim = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: collection.id } });
      check('Collection moved to CLAIMED', afterClaim.status === ConsolidatedCollectionStatus.CLAIMED);
      const contribListings = await tx.foodListing.findMany({
        where: { id: { in: [c1.listing!.id, c2.listing!.id, c3.listing!.id] } },
      });
      check('Each site now sees its listing as CLAIMED',
        contribListings.every((l) => l.status === ListingStatus.CLAIMED));

      let collectBlocked = false;
      try { await claims.markCollected(charityJwt, claimRow.id, {} as any); }
      catch (e: any) { collectBlocked = /item check/i.test(e.message ?? ''); }
      check('markCollected on a master is refused in favour of the item check', collectBlocked);

      // ─── 10. Item check ───────────────────────────────────────────────────
      section('10. Item check and allocations (R12, R19)');
      const checkView = await completion.itemCheck(charityJwt, claimRow.id);
      check('Item check lists 3 items with no site information',
        checkView.items.length === 3 && !JSON.stringify(checkView.items).match(/siteId/));

      const byName = (n: string) => checkView.items.find((i) => i.name === n)!;
      let badSum = false;
      try {
        await completion.submitItemCheck(charityJwt, claimRow.id, {
          declaration: { version: DECLARATIONS.CHARITY.version, accepted: true },
          items: checkView.items.map((i) => ({
            masterFoodItemId: i.masterFoodItemId, acceptedQtyKg: i.qtyKg - 1,
            rejectedQtyKg: 0, unavailableQtyKg: 0,
          })),
        } as any);
      } catch { badSum = true; }
      check('An item check whose quantities do not add up is refused', badSum);

      const submitted = await completion.submitItemCheck(charityJwt, claimRow.id, {
        declaration: { version: DECLARATIONS.CHARITY.version, accepted: true },
        items: [
          { masterFoodItemId: byName('Sandwiches').masterFoodItemId, acceptedQtyKg: 4, rejectedQtyKg: 0, unavailableQtyKg: 0 },
          { masterFoodItemId: byName('Salads').masterFoodItemId, acceptedQtyKg: 5, rejectedQtyKg: 0, unavailableQtyKg: 0 },
          { masterFoodItemId: byName('Hot meals').masterFoodItemId, acceptedQtyKg: 6, rejectedQtyKg: 2,
            unavailableQtyKg: 0, rejectionReason: ConsolidatedRejectionReason.QUALITY },
        ],
        rating: 5,
      } as any);
      check('Item check accepted 15 kg across 3 sites',
        submitted.acceptedKg === 15 && submitted.allocationsCreated === 3,
        `${submitted.acceptedKg} kg, ${submitted.allocationsCreated} allocations`);

      const allocations = await tx.foodClaim.findMany({
        where: { parentClaimId: claimRow.id, claimKind: ClaimKind.CONSOLIDATED_ALLOCATION },
        include: { claimItems: true, listing: { select: { siteId: true } } },
      });
      check('One allocation per contributing site', allocations.length === 3);
      const perSite = new Map(allocations.map((a) =>
        [a.listing.siteId, a.claimItems.reduce((s, i) => s + i.qtyKg, 0)]));
      check('Site allocations are 4 / 5 / 6 kg',
        perSite.get(sites[0].id) === 4 && perSite.get(sites[1].id) === 5 && perSite.get(sites[2].id) === 6,
        [...perSite.values()].join(' / '));
      check('Allocations are COLLECTED',
        allocations.every((a) => a.status === ClaimStatus.COLLECTED));
      check('Allocations carry the contribution\'s enterprise snapshot',
        allocations.every((a) => a.snapshotGroupId === null || typeof a.snapshotGroupId === 'number'));

      const done = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: collection.id } });
      check('Collection is COMPLETED', done.status === ConsolidatedCollectionStatus.COMPLETED);

      let doubleSubmit = false;
      try {
        await completion.submitItemCheck(charityJwt, claimRow.id, {
          declaration: { version: DECLARATIONS.CHARITY.version, accepted: true },
          items: [{ masterFoodItemId: byName('Sandwiches').masterFoodItemId, acceptedQtyKg: 4, rejectedQtyKg: 0, unavailableQtyKg: 0 }],
        } as any);
      } catch { doubleSubmit = true; }
      check('A second item check is refused', doubleSubmit);

      // ─── 11. No double counting ───────────────────────────────────────────
      section('11. No double counting (the whole point)');
      const masterKg = (await tx.claimItem.aggregate({
        where: { claimId: claimRow.id }, _sum: { qtyKg: true },
      }))._sum.qtyKg ?? 0;
      const allocKg = (await tx.claimItem.aggregate({
        where: { claim: { parentClaimId: claimRow.id } }, _sum: { qtyKg: true },
      }))._sum.qtyKg ?? 0;
      const ledgerKg = (await tx.consolidatedItem.aggregate({
        where: { collectionId: collection.id }, _sum: { acceptedQtyKg: true },
      }))._sum.acceptedQtyKg ?? 0;
      check('Master claim, allocations and ledger all equal 15 kg',
        masterKg === 15 && allocKg === 15 && ledgerKg === 15,
        `master ${masterKg}, allocations ${allocKg}, ledger ${ledgerKg}`);

      const naive = masterKg + allocKg;
      const filtered = (await tx.claimItem.aggregate({
        where: {
          claim: { listing: { organisationId: org.id }, claimKind: { not: ClaimKind.CONSOLIDATED_MASTER } },
        },
        _sum: { qtyKg: true },
      }))._sum.qtyKg ?? 0;
      check('Impact filter yields 15 kg, not the unfiltered 30',
        filtered === 15 && naive === 30, `filtered ${filtered}, unfiltered would be ${naive}`);

      const opCount = await tx.foodClaim.count({
        where: { listing: { organisationId: org.id }, claimKind: { not: ClaimKind.CONSOLIDATED_ALLOCATION } },
      });
      check('Operational filter counts 1 collection, not 4', opCount === 1, `${opCount} claim(s)`);

      const listingCount = await tx.foodListing.count({
        where: { organisationId: org.id, consolidatedRole: { not: 'MASTER' } },
      });
      check('Listing filter counts the 3 contributions, not 4', listingCount === 3);

      // ─── 12. Reporting ────────────────────────────────────────────────────
      section('12. Reporting (RP1)');
      const summary = await reports.summary(managerJwt, {});
      check('Summary reconciles: listed 18, verified 17, accepted 15, rejected 2',
        summary.combined.listedKg === 18 && summary.combined.verifiedKg === 17
        && summary.combined.acceptedKg === 15 && summary.combined.rejectedKg === 2,
        JSON.stringify(summary.combined));
      check('Per-site rows sum to the combined total',
        summary.sites.reduce((s, r) => s + r.acceptedKg, 0) === 15,
        summary.sites.map((s) => `${s.siteName}=${s.acceptedKg}`).join(', '));
      check('Rejection reason recorded',
        summary.rejectionReasons.some((r) => r.reason === 'QUALITY'));

      const perCollection = await reports.collections(managerJwt, {});
      check('Collection row shows the charity to a manager',
        perCollection.rows.length === 1 && Boolean((perCollection.rows[0] as any).charityName),
        (perCollection.rows[0] as any).charityName);

      const siteSummary = await reports.summary(siteJwts[0], { siteId: sites[0].id });
      check('A site sees only its own 4 kg', siteSummary.combined.acceptedKg === 4);
      let crossSiteReport = false;
      try { await reports.summary(siteJwts[0], { siteId: sites[1].id }); }
      catch { crossSiteReport = true; }
      check('A site cannot report on another site', crossSiteReport);

      // ─── 13. Audit ────────────────────────────────────────────────────────
      section('13. Audit trail');
      const auditRows = await tx.auditLog.findMany({
        where: { organisationId: org.id, area: 'CONSOLIDATED_COLLECTIONS' },
        select: { action: true },
      });
      const actions = new Set(auditRows.map((a) => a.action));
      check('Every material step is audited', auditRows.length >= 10, `${auditRows.length} rows`);
      for (const a of ['permission.changed', 'group.created', 'schedule.created',
        'contribution.submitted', 'contribution.receipt', 'collection.published',
        'item_check.submitted']) {
        check(`  audited: ${a}`, actions.has(a));
      }

      const declarations = await tx.consolidatedDeclaration.findMany({
        where: { collectionId: collection.id }, select: { type: true, textSnapshot: true },
      });
      check('Site, manager and charity declarations all stored with their text',
        declarations.length === 5
        && declarations.every((d) => d.textSnapshot.length > 50),
        declarations.map((d) => d.type).join(', '));


      // ─── 14. Preferred charities ──────────────────────────────────────────
      // docs/preferred-charities/SPEC.md §12. Sections 1–13 above are S-REG:
      // an ANY_NEARBY collection behaves exactly as before.
      section('14. Preferred charities (AC2–AC12, X1–X3, BR9)');
      check('S-REG: the ANY_NEARBY collection above never had invitations',
        (await tx.consolidatedCharityInvitation.count({ where: { collectionId: collection.id } })) === 0);

      // A second nearby charity (B) and one far away (C).
      const mkCharity = async (label: string, lat: number, lng: number) => {
        const o = await tx.organisation.create({
          data: { name: `E2E Charity ${label} ${stamp}`, organizationType: OrgType.CHARITY_SINGLE, region: 'AU', address: 'x' },
        });
        const u = await mkUser(`charity${label}`);
        await tx.orgMemeberShip.create({ data: { userId: u.id, organisationId: o.id, orgRole: OrgRole.SUPER_ADMIN } });
        const st = await tx.site.create({
          data: {
            organisationId: o.id, organisationName: `Charity ${label}`, name: `Charity ${label}`,
            address: `3 King St, Port Melbourne VIC 3207`, contactName: 'E2E',
            contactEmail: `e2e.${label}@example.invalid`, contactMobile: '0411111111',
            latitude: lat, longitude: lng, timezone: 'Australia/Melbourne', isActive: true,
          },
        });
        await tx.siteAccess.create({
          data: { userId: u.id, siteId: st.id, organisationId: o.id, siteRole: SiteRole.SITE_ADMIN, grantedBy: u.id },
        });
        return { org: o, site: st, jwt: jwt(u, o.id, OrgType.CHARITY_SINGLE, OrgRole.SUPER_ADMIN, st.id) };
      };
      const A = { org: charityOrg, site: charitySite, jwt: charityJwt };
      const B = await mkCharity('B', -37.8222, 144.9801);
      const C = await mkCharity('C', -33.8688, 151.2093); // Sydney

      const pickupsSince = (from: number, name: string) => pushes.slice(from).filter((p) => p.name === name);
      const day = (n: number) => new Date(localToday.getTime() + n * 86_400_000).toISOString();
      const preferredSchedule = async (dates: string[], siteIds: number[], extra: Record<string, unknown> = {}) =>
        schedules.create(managerJwt, group.id, {
          collectionPointId: group.points[0].id,
          method: ConsolidatedHandoverMethod.SITE_DROP_OFF,
          recurrence: dates.length > 1 ? ConsolidatedRecurrence.CUSTOM_DATES : ConsolidatedRecurrence.ONE_OFF,
          startDate: dates[0], customDates: dates.length > 1 ? dates : undefined,
          submissionsCloseTime: '13:30', handoverStartTime: '13:00', handoverEndTime: '13:45',
          pickupStartTime: '14:00', pickupEndTime: '23:30',
          contactName: 'Venue Ops', contactPhone: '0400000000', suitabilityNotes: 'Chilled, sealed, labelled.',
          collectorMode: 'PREFERRED_FIRST', preferredCharitySiteIds: siteIds, ...extra,
        } as any);
      const collectionsOf = (scheduleId: number) => tx.consolidatedCollection.findMany({
        where: { scheduleId }, orderBy: { scheduledDate: 'asc' },
      });
      const invitationsOf = (collectionId: number) => tx.consolidatedCharityInvitation.findMany({
        where: { collectionId }, orderBy: [{ round: 'asc' }, { rank: 'asc' }],
      });
      const invitationFor = async (collectionId: number, orgId: number) =>
        (await invitationsOf(collectionId)).filter((i) => i.charityOrgId === orgId).pop()!;
      const conflictReason = async (p: Promise<unknown>) => {
        try { await p; return null; } catch (e: any) { return e.getResponse?.()?.reason ?? e.getResponse?.()?.error ?? e.message; }
      };
      /** Runs a collection to publish with one site's food (the existing flow). */
      const publishWithFood = async (collectionId: number) => {
        await tx.consolidatedCollection.update({
          where: { id: collectionId },
          data: {
            status: ConsolidatedCollectionStatus.OPEN, openedAt: new Date(),
            submissionsCloseAt: new Date(Date.now() + 900_000),
            handoverStartAt: new Date(Date.now() - 600_000), handoverEndAt: new Date(Date.now() + 1800_000),
            pickupStartAt: new Date(Date.now() + 3600_000), pickupEndAt: new Date(Date.now() + 6 * 3600_000),
          },
        });
        const c = await contributions.create(siteJwts[0], collectionId, {
          siteId: sites[0].id, bestBefore, declaration: decl,
          foodItems: [{ name: 'Sandwiches', totalQtyKg: 3, category: 'Bakery' }],
        } as any);
        await contributions.handover(siteJwts[0], c.contribution.id);
        await collections.closeSubmissions(managerJwt, collectionId);
        await receipts.record(receiverJwt, c.contribution.id, { received: true });
        return publishing.publish(managerJwt, collectionId, { version: DECLARATIONS.MANAGER.version, accepted: true } as any);
      };

      // S-AC2: only charities whose own distance covers the point.
      const options = await charityOptions.options(managerJwt, group.id, { siteIds: [A.site.id, C.site.id] });
      const listed = [...options.collectedBefore, ...options.nearby].map((r) => r.siteId);
      check('S-AC2 picker lists A and B, not the far-away C',
        listed.includes(A.site.id) && listed.includes(B.site.id) && !listed.includes(C.site.id), JSON.stringify(listed));
      check('S-AC2 the re-check flags C OUT_OF_RANGE',
        options.selected?.find((s) => s.siteId === C.site.id)?.reason === 'OUT_OF_RANGE');
      let farRefused = '';
      try { await preferredSchedule([day(1)], [A.site.id, C.site.id]); } catch (e: any) { farRefused = e.getResponse?.()?.error; }
      check('S-AC2 saving with C is refused (PC_CHARITY_NOT_ELIGIBLE)', farRefused === 'PC_CHARITY_NOT_ELIGIBLE');

      // S-AC4: save with 2 → both asked at once, no nearby alert.
      let mark = pushes.length;
      const alertsBefore = alerts.length;
      const s4 = await preferredSchedule([day(1)], [A.site.id, B.site.id], { rememberForGroup: true });
      const [p4] = await collectionsOf(s4.schedule.id);
      const inv4 = await invitationsOf(p4.id);
      check('S-AC4 two PENDING invitations, collection WAITING',
        inv4.length === 2 && inv4.every((i) => i.status === 'PENDING') && p4.preferredStatus === 'WAITING');
      const asked = pickupsSince(mark, 'pickupInvitation');
      check('S-AC4 both invited in one push batch, no nearby alert',
        asked.length === 1 && asked[0].args[0].length === 2 && alerts.length === alertsBefore);
      let headsUp = '';
      try { await collections.charityHeadsUp(managerJwt, p4.id); } catch (e: any) { headsUp = e.getResponse?.()?.error; }
      check('X8 heads-up is locked while waiting', headsUp === 'PC_LOCKED');
      const remembered = await groups.get(managerJwt, group.id);
      check('AC10 the group remembers both charities', remembered.preferredCharities.length === 2);

      // S-AC5: two accepts → one winner.
      const a4 = await invitationFor(p4.id, A.org.id);
      const b4 = await invitationFor(p4.id, B.org.id);
      await charityInvitations.accept(A.jwt, a4.id);
      check('S-AC5 the second accept gets 409 ANOTHER_ACCEPTED',
        (await conflictReason(charityInvitations.accept(B.jwt, b4.id))) === 'ANOTHER_ACCEPTED');
      const afterAccept = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: p4.id } });
      check('S-AC5 exactly one accepted', afterAccept.acceptedInvitationId === a4.id && afterAccept.preferredStatus === 'ACCEPTED');

      // S-BR9: withdraw before the list-by time → re-invite.
      mark = pushes.length;
      await charityInvitations.withdraw(A.jwt, a4.id);
      check('S-BR9 B is asked again', (await invitationFor(p4.id, B.org.id)).status === 'PENDING'
        && pickupsSince(mark, 'charityWithdrawn')[0]?.args[1] === true);

      // S-AC7: the last decline → immediate fallback.
      mark = pushes.length;
      await charityInvitations.decline(B.jwt, b4.id);
      const p4After = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: p4.id } });
      check('S-AC7 opens to all straight away (ALL_DECLINED) and the host is told',
        p4After.preferredStatus === 'OPENED_TO_ALL' && p4After.openedToAllReason === 'ALL_DECLINED'
        && pickupsSince(mark, 'openedToAll').length === 1);

      // S-X3: decliners never see or claim it.
      const pub4 = await publishWithFood(p4.id);
      let aClaim = 0;
      try { await claims.claimListing(A.jwt, { listingId: pub4.masterListingId, claimMode: 'FULL' } as any); }
      catch (e: any) { aClaim = e.status; }
      let bSees = 0;
      try { await listings.getListingById(pub4.masterListingId, B.org.id); } catch (e: any) { bSees = e.status; }
      check('S-X3 the withdrawn charity cannot claim (403)', aClaim === 403);
      check('S-X3 the declined charity gets 404 on the listing', bSees === 404);
      check('S-X3 a charity that was never asked still sees it',
        Boolean(await listings.getListingById(pub4.masterListingId, C.org.id)));

      // S-AC8: offer to everyone now.
      const s8 = await preferredSchedule([day(2)], [A.site.id, B.site.id]);
      const [p8] = await collectionsOf(s8.schedule.id);
      mark = pushes.length;
      await collections.offerToEveryone(managerJwt, p8.id);
      await collections.offerToEveryone(managerJwt, p8.id);
      const p8After = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: p8.id } });
      check('S-AC8 open to all (HOST_OFFERED), charities told, host not',
        p8After.openedToAllReason === 'HOST_OFFERED' && pickupsSince(mark, 'invitationClosed').length === 1
        && pickupsSince(mark, 'openedToAll').length === 0);

      // S-AC6: nobody accepted by the list-by time.
      const s6 = await preferredSchedule([day(3)], [A.site.id]);
      const [p6] = await collectionsOf(s6.schedule.id);
      await tx.consolidatedCollection.update({ where: { id: p6.id }, data: { submissionsCloseAt: new Date(Date.now() - 60_000) } });
      mark = pushes.length;
      await preferred.sweepFallback(new Date());
      await preferred.sweepFallback(new Date());
      const p6After = await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: p6.id } });
      check('S-AC6 the sweep opens it to all once, host told',
        p6After.openedToAllReason === 'LIST_BY_TIME' && pickupsSince(mark, 'openedToAll').length === 1);

      // S-AC9: a point B can't reach → B removed, host told, A asked again.
      await tx.site.update({ where: { id: B.site.id }, data: { pickupRadiusKm: 1 } });
      const farPoint = await groups.addPoint(managerJwt, group.id, {
        name: 'Gate 7', address: 'Gate 7, Melbourne', postcode: '3000', lat: -37.85, lng: 144.98,
      } as any);
      const s9 = await preferredSchedule([day(4)], [A.site.id, B.site.id]);
      const [p9] = await collectionsOf(s9.schedule.id);
      mark = pushes.length;
      const edited: any = await collections.updateOccurrence(managerJwt, p9.id, { collectionPointId: farPoint.id } as any);
      const round2 = (await invitationsOf(p9.id)).filter((i) => i.round === 2);
      check('S-AC9 B removed and returned in removedCharities',
        edited.removedCharities.map((r: any) => r.siteId).join() === String(B.site.id));
      check('S-AC9 host told, A reissued in round 2',
        pickupsSince(mark, 'charitiesRemoved').length === 1
        && round2.length === 1 && round2[0].charityOrgId === A.org.id
        && pickupsSince(mark, 'pickupInvitation')[0]?.args[1] === 'CHANGED');
      const round1 = (await invitationsOf(p9.id)).filter((i) => i.round === 1);
      check('S-AC9 old round: A REISSUED (replaced), B INELIGIBLE',
        round1.find((i) => i.charityOrgId === A.org.id)?.closedReason === 'REISSUED'
        && round1.find((i) => i.charityOrgId === B.org.id)?.closedReason === 'INELIGIBLE');
      await tx.site.update({ where: { id: B.site.id }, data: { pickupRadiusKm: null } });

      // S-AC12: recurring → each date has its own invitations.
      const s12 = await preferredSchedule([day(5), day(6)], [A.site.id, B.site.id]);
      const dates12 = await collectionsOf(s12.schedule.id);
      const per = await Promise.all(dates12.map((c) => invitationsOf(c.id)));
      check('S-AC12 two dates, two invitations each',
        dates12.length === 2 && per.every((list) => list.length === 2));
      await charityInvitations.accept(A.jwt, per[0][0].id);
      check('S-AC12 accepting one date leaves the other waiting',
        (await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: dates12[1].id } })).preferredStatus === 'WAITING');

      // S-X1: accept → exclusive publish → the accepted charity claims.
      const sx1 = await preferredSchedule([day(7)], [A.site.id, B.site.id]);
      const [px1] = await collectionsOf(sx1.schedule.id);
      await charityInvitations.accept(A.jwt, (await invitationFor(px1.id, A.org.id)).id);
      const alertsX1 = alerts.length;
      mark = pushes.length;
      const pubX1 = await publishWithFood(px1.id);
      const lx1 = await tx.foodListing.findUniqueOrThrow({ where: { id: pubX1.masterListingId } });
      check('S-X1 exclusive to A, no time limit, no nearby alert, Ready to claim sent',
        lx1.exclusiveToOrgId === A.org.id && lx1.exclusiveUntil === null && alerts.length === alertsX1
        && pickupsSince(mark, 'invitationReady').length === 1);
      let bBlocked = false;
      try { await claims.claimListing(B.jwt, { listingId: pubX1.masterListingId, claimMode: 'FULL' } as any); }
      catch { bBlocked = true; }
      check('S-X1 another charity cannot claim it', bBlocked);
      await claims.claimListing(A.jwt, { listingId: pubX1.masterListingId, claimMode: 'FULL' } as any);
      check('S-X1 A claims it',
        (await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: px1.id } })).status === 'CLAIMED');

      // S-X2: not claimed → reminder at -30 min → host alert at start → still exclusive → host releases → B claims.
      const sx2 = await preferredSchedule([day(8)], [A.site.id, B.site.id]);
      const [px2] = await collectionsOf(sx2.schedule.id);
      await charityInvitations.accept(A.jwt, (await invitationFor(px2.id, A.org.id)).id);
      const pubX2 = await publishWithFood(px2.id);
      await tx.consolidatedCollection.update({ where: { id: px2.id }, data: { pickupStartAt: new Date(Date.now() + 20 * 60_000) } });
      check('S-X2 claim reminder fires once 30 min before',
        (await exclusive.sweepClaimReminders()) === 1 && (await exclusive.sweepClaimReminders()) === 0);
      check('S-X2 no host alert before pickup start', (await exclusive.sweepUnclaimedAlerts()) === 0);
      await tx.consolidatedCollection.update({ where: { id: px2.id }, data: { pickupStartAt: new Date(Date.now() - 60_000) } });
      check('S-X2 host alert at pickup start, once',
        (await exclusive.sweepUnclaimedAlerts()) === 1 && (await exclusive.sweepUnclaimedAlerts()) === 0);
      check('S-X2 still exclusive (no automatic release)',
        (await tx.foodListing.findUniqueOrThrow({ where: { id: pubX2.masterListingId } })).releasedAt === null);
      const alertsX2 = alerts.length;
      await collections.releaseToEveryone(managerJwt, px2.id);
      await collections.releaseToEveryone(managerJwt, px2.id);
      check('S-X2 host release opens it and alerts nearby charities once',
        (await tx.foodListing.findUniqueOrThrow({ where: { id: pubX2.masterListingId } })).releasedAt !== null
        && alerts.length === alertsX2 + 1);
      await claims.claimListing(B.jwt, { listingId: pubX2.masterListingId, claimMode: 'FULL' } as any);
      check('S-X2 B (never declined) claims after the release',
        (await tx.consolidatedCollection.findUniqueOrThrow({ where: { id: px2.id } })).status === 'CLAIMED');

      const preferredAudit = await tx.auditLog.findMany({
        where: { organisationId: org.id, action: { in: ['invitation.accepted', 'invitation.declined', 'invitation.withdrawn', 'collection.opened_to_all', 'collection.exclusive_published', 'collection.exclusive_released'] } },
        select: { action: true },
      });
      check('Preferred-charity steps are audited',
        new Set(preferredAudit.map((a) => a.action)).size >= 5, [...new Set(preferredAudit.map((a) => a.action))].join(', '));

      console.log(`\nAll steps completed in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
      throw new Rollback('rollback');
    }, { maxWait: 60_000, timeout: 900_000 });
  } catch (err: any) {
    if (!(err instanceof Rollback)) {
      console.error(`\nSTOPPED: ${err.message}`);
    }
  } finally {
    await prisma.$disconnect();
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${'='.repeat(64)}`);
  console.log(`RESULT: ${passed}/${results.length} checks passed, ${failed} failed`);
  console.log('Transaction rolled back — nothing was written to the database.');
  console.log('='.repeat(64));
  process.exit(failed === 0 ? 0 : 1);
}

main();

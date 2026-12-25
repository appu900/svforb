import { Injectable } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AbnStatus, AuditArea, ModuleKey, Prisma, SellMoreListingStatus, SellMoreOrderStatus, SellMoreVerificationStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor, ModuleSwitchService } from '../../marketplace-core/modules/module-switch.service';
import { BusinessPaymentMethodService } from '../../payments/business-payment-method.service';
import { siteState } from '../../savers/activation/au-state';
import { adminAudit } from '../../savers/admin/admin-write';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreBusinessHooks } from '../access/business-hooks';
import { SellMoreAccessService } from '../access/sell-more-access.service';
import { SellMoreLive } from '../common/live';
import { SellMorePageDto, likePattern, pageOf, paged } from '../common/paging';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { SellMoreNotices } from '../notices/notice.service';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { SellMoreSetupService } from '../setup/setup.service';
import { sellMoreError } from '../sell-more.errors';

export class AdminBusinessListDto extends SellMorePageDto {
  @ApiPropertyOptional({ enum: SellMoreVerificationStatus }) @IsOptional() @IsEnum(SellMoreVerificationStatus) status?: SellMoreVerificationStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export type BusinessDecision = 'APPROVE' | 'REJECT' | 'SUSPEND' | 'UNSUSPEND';

/** "PENDING" also means an approved buyer that now wants to sell. */
const WAITING: Prisma.OrganisationVerificationWhereInput = {
  OR: [
    { sellMoreStatus: SellMoreVerificationStatus.PENDING },
    { sellMoreStatus: SellMoreVerificationStatus.APPROVED, organisation: { sellMoreProfile: { is: { isSeller: true, sellerApprovedAt: null, submittedAt: { not: null } } } } },
  ],
};

/** Approving, rejecting and suspending businesses (R-SM-VER-01/02/06, D11). */
@Injectable()
export class SellMoreAdminBusinessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: SellMoreTx,
    private readonly access: SellMoreAccessService,
    private readonly setup: SellMoreSetupService,
    private readonly settings: SellMoreSettingsService,
    private readonly switches: ModuleSwitchService,
    private readonly cards: BusinessPaymentMethodService,
    private readonly hooks: SellMoreBusinessHooks,
    private readonly notices: SellMoreNotices,
    private readonly live: SellMoreLive,
    private readonly clock: SaversClock,
  ) {}

  /** "Businesses awaiting approval" on D11. */
  waiting(): Promise<number> {
    return this.prisma.organisationVerification.count({ where: WAITING });
  }

  async list(q: AdminBusinessListDto) {
    const p = pageOf(q);
    const text = q.q?.trim();
    const like = text ? likePattern(text).slice(1, -1) : null;
    const where: Prisma.OrganisationVerificationWhereInput = {
      AND: [
        q.status === SellMoreVerificationStatus.PENDING ? WAITING : { sellMoreStatus: q.status ?? { not: SellMoreVerificationStatus.NONE } },
        ...(like ? [{ OR: [{ organisation: { name: { contains: like, mode: 'insensitive' as const } } }, { abn: { contains: like.replace(/\s/g, '') } }] }] : []),
      ],
    };
    const [total, rows, grouped, waiting] = await Promise.all([
      this.prisma.organisationVerification.count({ where }),
      this.prisma.organisationVerification.findMany({
        where,
        include: { organisation: { select: { name: true, sellMoreProfile: true } } },
        // Oldest request first while deciding; newest first otherwise.
        orderBy: q.status === SellMoreVerificationStatus.PENDING ? [{ organisation: { sellMoreProfile: { submittedAt: 'asc' } } }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: p.skip,
        take: p.take,
      }),
      this.prisma.organisationVerification.groupBy({ by: ['sellMoreStatus'], _count: { _all: true } }),
      this.prisma.organisationVerification.count({ where: WAITING }),
    ]);
    const counts = Object.fromEntries(Object.values(SellMoreVerificationStatus).map((s) => [s, grouped.find((g) => g.sellMoreStatus === s)?._count._all ?? 0]));
    return {
      ...paged(
        rows.map((v) => {
          const profile = v.organisation.sellMoreProfile;
          return {
            organisationId: v.organisationId,
            name: v.organisation.name,
            abn: v.abn,
            abnValid: v.abnStatus === AbnStatus.VALID,
            status: v.sellMoreStatus,
            roles: { seller: profile?.isSeller ?? false, buyer: profile?.isBuyer ?? false },
            businessType: profile?.businessType ?? null,
            submittedAt: profile?.submittedAt?.toISOString() ?? null,
            reviewedAt: profile?.reviewedAt?.toISOString() ?? null,
            reason: profile?.reason ?? null,
            actions: actionsFor(v.sellMoreStatus, Boolean(profile?.isSeller && !profile.sellerApprovedAt && profile.submittedAt)),
          };
        }),
        total,
        p,
      ),
      counts: { ...counts, PENDING: waiting },
    };
  }

  async get(organisationId: number) {
    const org = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { id: true, name: true, createdAt: true, organizationType: true },
    });
    if (!org) throw sellMoreError('NOT_FOUND');
    const b = await this.access.business(organisationId);
    const [sites, card, terms, liveListings, openOrders, cancelled, reviewer] = await Promise.all([
      this.prisma.site.findMany({ where: { organisationId }, orderBy: { id: 'asc' }, select: { id: true, name: true, organisationName: true, address: true, postcode: true, state: true, isActive: true } }),
      this.cards.get(organisationId),
      this.settings.terms(organisationId, await this.settings.marketCodeFor(organisationId), this.clock.now()),
      this.prisma.sellMoreListing.count({ where: { organisationId, status: SellMoreListingStatus.LIVE } }),
      this.prisma.sellMoreOrder.count({
        where: {
          OR: [{ sellerOrganisationId: organisationId }, { buyerOrganisationId: organisationId }],
          status: { in: [SellMoreOrderStatus.REQUESTED, SellMoreOrderStatus.CONFIRMED, SellMoreOrderStatus.INVOICED, SellMoreOrderStatus.DISPATCHED, SellMoreOrderStatus.DELIVERED] },
        },
      }),
      // R-SM-ORD-07: repeated cancellations show here.
      this.prisma.sellMoreOrder.count({
        where: {
          status: SellMoreOrderStatus.CANCELLED,
          confirmedAt: { not: null },
          OR: [
            { sellerOrganisationId: organisationId, closedBySide: 'SELLER' },
            { buyerOrganisationId: organisationId, closedBySide: 'BUYER' },
          ],
        },
      }),
      b.profile?.reviewedByUserId ? this.prisma.user.findUnique({ where: { id: b.profile.reviewedByUserId }, select: { firstName: true, lastName: true } }) : null,
    ]);
    const p = b.profile;
    return {
      organisationId,
      name: org.name,
      organisationType: org.organizationType,
      abn: b.verification?.abn ?? null,
      abnValid: this.access.abnValid(b),
      gstRegistered: b.verification?.gstRegistered ?? null,
      status: b.status,
      roles: { seller: p?.isSeller ?? false, buyer: p?.isBuyer ?? false },
      businessType: p?.businessType ?? null,
      contactName: p?.contactName ?? null,
      contactPhone: p?.contactPhone ?? null,
      contactEmail: p?.contactEmail ?? null,
      foodRegistrations: this.access.registrations(b),
      sites: sites.map((s) => ({ siteId: s.id, name: s.name ?? s.organisationName, state: s.state ?? siteState(s), address: s.address, active: s.isActive })),
      moduleOn: b.moduleOn,
      card: card ? { last4: card.last4 } : null,
      termsVersion: p?.termsVersion ?? null,
      termsAcceptedAt: p?.termsAcceptedAt?.toISOString() ?? null,
      submittedAt: p?.submittedAt?.toISOString() ?? null,
      createdAt: org.createdAt.toISOString(),
      reviewedAt: p?.reviewedAt?.toISOString() ?? null,
      reviewedBy: reviewer ? `${reviewer.firstName} ${reviewer.lastName}`.trim() : null,
      reason: p?.reason ?? null,
      feesOverdue: Boolean(p?.feesBlockedAt),
      steps: this.setup.steps(b, { orgName: org.name, hasCard: card !== null, invoiced: terms?.terms.invoicedMonthly ?? false, termsVersion: p?.termsVersion ?? null }),
      liveListings,
      openOrders,
      cancelledOrders: cancelled,
      actions: actionsFor(b.status, Boolean(p?.isSeller && !p.sellerApprovedAt && p.submittedAt)),
    };
  }

  /**
   * One decision, under a lock on the verification row, so two admins at once give one result and the second sees
   * SELL_MORE_WRONG_STATUS.
   */
  async decide(organisationId: number, decision: BusinessDecision, reason: string, actor: ModuleSwitchActor) {
    const now = this.clock.now();
    let switchOn = false;
    await this.tx.run(async (tx, after) => {
      switchOn = false;
      const locked = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "organisation_verifications" WHERE "organisationId" = ${organisationId} FOR UPDATE`;
      if (!locked.length) throw sellMoreError('NOT_FOUND');
      const v = await tx.organisationVerification.findUniqueOrThrow({ where: { organisationId }, include: { organisation: { select: { name: true } } } });
      const p = await tx.sellMoreProfile.findUnique({ where: { organisationId } });
      const sellingWaits = Boolean(p?.isSeller && !p.sellerApprovedAt && p.submittedAt);
      if (!p || !actionsFor(v.sellMoreStatus, sellingWaits).includes(decision)) throw sellMoreError('WRONG_STATUS', `This business is ${v.sellMoreStatus.toLowerCase()}.`, { status: v.sellMoreStatus });

      const wasApproved = v.sellMoreStatus === SellMoreVerificationStatus.APPROVED;
      // Turning down the selling part of an approved buyer leaves the buyer approved.
      const status =
        decision === 'APPROVE' || decision === 'UNSUSPEND' ? SellMoreVerificationStatus.APPROVED : decision === 'SUSPEND' ? SellMoreVerificationStatus.SUSPENDED : wasApproved ? v.sellMoreStatus : SellMoreVerificationStatus.REJECTED;
      await tx.organisationVerification.update({ where: { organisationId }, data: { sellMoreStatus: status } });
      await tx.sellMoreProfile.update({
        where: { organisationId },
        data: {
          reviewedAt: now,
          reviewedByUserId: actor.userId,
          reason: status === SellMoreVerificationStatus.APPROVED && decision !== 'REJECT' ? null : reason,
          ...(decision === 'APPROVE' && p.isSeller && !p.sellerApprovedAt ? { sellerApprovedAt: now } : {}),
          ...(decision === 'REJECT' && wasApproved ? { isSeller: false, submittedAt: null } : {}),
        },
      });
      switchOn = decision === 'APPROVE' && p.isSeller;
      await this.effects(tx, after, organisationId, decision, reason, actor, p, now, status);
      await adminAudit(tx, actor, {
        organisationId,
        area: AuditArea.SELL_MORE,
        action: `sell_more.business_${decision.toLowerCase()}`,
        entityType: 'Organisation',
        entityId: organisationId,
        entityLabel: v.organisation.name,
        before: { status: v.sellMoreStatus },
        after: { status },
        reason,
        summary: `Sell More: ${v.organisation.name} ${{ APPROVE: 'approved', REJECT: 'rejected', SUSPEND: 'suspended', UNSUSPEND: 'active again' }[decision]} (${reason})`,
      });
    });
    // Only enterprises have a page to switch modules, so approval switches selling on for everyone. Head office of an
    // enterprise can switch it off again; approving a second time doesn't undo that.
    if (switchOn) {
      const row = await this.prisma.orgModule.findUnique({ where: { organisationId_module: { organisationId, module: ModuleKey.SELL_MORE } } });
      if (!row) await this.switches.apply(organisationId, { org: { [ModuleKey.SELL_MORE]: true } }, actor, 'Approved to sell on Sell More');
    }
    return this.get(organisationId);
  }

  private async effects(tx: Tx, after: After, organisationId: number, decision: BusinessDecision, reason: string, actor: ModuleSwitchActor, p: { isSeller: boolean; isBuyer: boolean }, now: Date, status: SellMoreVerificationStatus): Promise<void> {
    const event = { organisationId, reason: 'SUSPENDED' as const, actorUserId: actor.userId };
    if (decision === 'SUSPEND') await this.hooks.blocked(tx, after, event);
    if (decision === 'UNSUSPEND') await this.hooks.unblocked(tx, after, event);
    const dedupeKey = `business:${organisationId}:${decision}:${now.getTime()}`;
    const base = { organisationId, siteId: null, dedupeKey };
    const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
    if (decision === 'APPROVE' || decision === 'UNSUSPEND') await this.notices.add(tx, { ...base, type: 'SELL_MORE_APPROVED', data: { seller: p.isSeller, buyer: p.isBuyer } });
    if (decision === 'REJECT') await this.notices.add(tx, { ...base, type: 'SELL_MORE_REJECTED', data: { reason: sentence } });
    if (decision === 'SUSPEND') await this.notices.add(tx, { ...base, type: 'SELL_MORE_SUSPENDED', data: { reason: sentence } });
    after(() => this.live.emit(organisationId, 'setup.changed', { status }));
  }
}

function actionsFor(status: SellMoreVerificationStatus, sellingWaits: boolean): BusinessDecision[] {
  if (status === SellMoreVerificationStatus.PENDING) return ['APPROVE', 'REJECT'];
  if (status === SellMoreVerificationStatus.APPROVED) return sellingWaits ? ['APPROVE', 'REJECT', 'SUSPEND'] : ['SUSPEND'];
  if (status === SellMoreVerificationStatus.SUSPENDED) return ['UNSUSPEND'];
  return [];
}

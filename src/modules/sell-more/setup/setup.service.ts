import { Injectable } from '@nestjs/common';
import { AbnStatus, AuditArea, EnterpriseRole, OrgRole, SellMoreVerificationStatus, SiteRole } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { VerificationService } from '../../marketplace-core/verification/verification.service';
import { BusinessPaymentMethodService } from '../../payments/business-payment-method.service';
import { siteState } from '../../savers/activation/au-state';
import { adminAudit } from '../../savers/admin/admin-write';
import { SaversClock } from '../../savers/savers-clock';
import { hiddenDescription } from '../access/describe';
import { BusinessState, SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreTx } from '../common/sell-more-tx';
import { SellMoreMarket, SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { SellMoreException, sellMoreError } from '../sell-more.errors';
import { SellMoreMemberDto, SellMoreSetupDto, SellMoreSubmitDto } from './setup.dto';

export type StepKey = 'BUSINESS_DETAILS' | 'BUSINESS_TYPE' | 'FOOD_REGISTRATION' | 'PAYMENT_CARD' | 'TERMS';
export interface Step {
  key: StepKey;
  state: 'DONE' | 'TO_DO' | 'NOT_NEEDED';
  message: string | null;
}

const OPEN_FOR_EDITS: readonly SellMoreVerificationStatus[] = [
  SellMoreVerificationStatus.NONE,
  SellMoreVerificationStatus.PENDING,
  SellMoreVerificationStatus.REJECTED,
  SellMoreVerificationStatus.APPROVED,
];

/** Seller and buyer set-up, permissions and what still stands in the way (SPEC §2, §3; CONTRACT B.1). */
@Injectable()
export class SellMoreSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly settings: SellMoreSettingsService,
    private readonly verification: VerificationService,
    private readonly cards: BusinessPaymentMethodService,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  async view(caller: SellMoreCaller) {
    const now = this.clock.now();
    const organisationId = caller.organisationId;
    const [org, b, card, marketCode, sites] = await Promise.all([
      this.prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { name: true } }),
      this.access.business(organisationId),
      this.cards.get(organisationId),
      this.settings.marketCodeFor(organisationId),
      this.prisma.site.findMany({
        where: { organisationId, isActive: true, ...(caller.reach ? { id: { in: caller.reach } } : {}) },
        orderBy: { id: 'asc' },
        select: { id: true, name: true, organisationName: true, address: true, postcode: true, state: true, marketCode: true, latitude: true, longitude: true },
      }),
    ]);
    const market = await this.marketOrNull(marketCode, now);
    const fees = await this.settings.terms(organisationId, marketCode, now);
    const p = b.profile;
    const registrations = this.access.registrations(b);
    const siteRows = sites.map((s) => {
      const state = s.state ?? siteState(s);
      const missing = [
        ...(state ? [] : ['STATE']),
        ...(s.marketCode ? [] : ['MARKET']),
        ...(s.latitude !== null && s.longitude !== null ? [] : ['LOCATION']),
        ...(p?.isSeller && !registrations.some((r) => r.state === state) ? ['FOOD_REGISTRATION'] : []),
      ];
      return { siteId: s.id, name: s.name ?? s.organisationName, state, ready: missing.length === 0, missing };
    });
    const steps = this.steps(b, { orgName: org.name, hasCard: card !== null, invoiced: fees?.terms.invoicedMonthly ?? false, termsVersion: market?.settings.termsVersion ?? null });
    const blockers = this.sellingBlockers(b, { market, feesActive: fees?.active ?? false, hasCard: card !== null, invoiced: fees?.terms.invoicedMonthly ?? false });
    const editable = caller.isHeadOffice && OPEN_FOR_EDITS.includes(b.status);
    const firstState = siteRows.find((s) => s.state)?.state ?? null;
    const headOffice = caller.isHeadOffice || caller.viewOnly;
    return {
      status: b.status,
      reason: b.status === SellMoreVerificationStatus.REJECTED || b.status === SellMoreVerificationStatus.SUSPENDED ? (p?.reason ?? null) : null,
      moduleOn: b.moduleOn,
      canSell: caller.maySell && this.access.sellBlocker(b) === null,
      canBuy: caller.mayBuy && this.access.buyBlocker(b) === null,
      roles: { seller: p?.isSeller ?? false, buyer: p?.isBuyer ?? false },
      businessType: p?.businessType ?? null,
      descriptionPreview: p?.businessType ? hiddenDescription({ state: firstState, businessType: p.businessType }) : null,
      steps,
      terms: {
        version: market?.settings.termsVersion ?? '',
        url: market?.settings.termsUrl ?? null,
        accepted: Boolean(market && p?.termsVersion === market.settings.termsVersion),
      },
      fees: fees?.terms ?? null,
      sites: siteRows,
      blockers: blockers.map((k) => `SELL_MORE_${k}`),
      // Only the people who can see the setup form get what is typed in it.
      contactName: headOffice ? (p?.contactName ?? null) : null,
      contactPhone: headOffice ? (p?.contactPhone ?? null) : null,
      contactEmail: headOffice ? (p?.contactEmail ?? null) : null,
      abn: headOffice ? (b.verification?.abn ?? null) : null,
      foodRegistrations: headOffice ? registrations : [],
      actions: [
        ...(editable ? ['EDIT_SETUP'] : []),
        ...(editable && this.maySubmit(b, steps) ? ['SUBMIT_SETUP'] : []),
        ...(caller.isHeadOffice ? ['MANAGE_MEMBERS', 'SAVE_CARD'] : []),
      ],
    };
  }

  /** R-SM-VER-05, as codes without the prefix. `site` checks are separate because they depend on the listing's site. */
  sellingBlockers(b: BusinessState, x: { market: SellMoreMarket | null; feesActive: boolean; hasCard: boolean; invoiced: boolean }) {
    const base = this.access.sellBlocker(b);
    return [
      ...(base ? [base] : []),
      ...(!x.market || !x.market.live ? (['MARKET_NOT_LIVE'] as const) : []),
      ...(x.market && !x.feesActive ? (['FEE_NOT_SET'] as const) : []),
      ...(x.market && b.profile?.termsVersion !== x.market.settings.termsVersion ? (['TERMS_REQUIRED'] as const) : []),
      ...(!x.hasCard && !x.invoiced ? (['CARD_REQUIRED'] as const) : []),
      ...(b.profile?.feesBlockedAt ? (['FEES_OVERDUE'] as const) : []),
    ];
  }

  async save(caller: SellMoreCaller, dto: SellMoreSetupDto, actor: ModuleSwitchActor) {
    this.access.requireHeadOffice(caller);
    if (!dto.roles.seller && !dto.roles.buyer) throw sellMoreError('WRONG_STATUS', 'Choose whether you want to sell, buy, or both.');
    const before = await this.access.business(caller.organisationId);
    if (before.status === SellMoreVerificationStatus.SUSPENDED) throw sellMoreError('SUSPENDED');

    // Shared with Savers: changing the ABN of an approved business sends it back for approval (R-SM-VER-08).
    if (dto.abn !== undefined || dto.foodRegistrations !== undefined) {
      await this.verification.upsert(caller.organisationId, { abn: dto.abn, foodRegistrations: dto.foodRegistrations }, caller.userId);
    }
    const data = {
      isSeller: dto.roles.seller,
      isBuyer: dto.roles.buyer,
      businessType: dto.businessType,
      contactName: dto.contactName,
      contactPhone: dto.contactPhone,
      contactEmail: dto.contactEmail.toLowerCase(),
    };
    await this.tx.run(async (tx) => {
      await tx.sellMoreProfile.upsert({ where: { organisationId: caller.organisationId }, create: { organisationId: caller.organisationId, ...data }, update: data });
      await adminAudit(tx, actor, {
        organisationId: caller.organisationId,
        area: AuditArea.SELL_MORE,
        action: 'sell_more.setup_saved',
        entityType: 'Organisation',
        entityId: caller.organisationId,
        entityLabel: null,
        before: before.profile ? { roles: { seller: before.profile.isSeller, buyer: before.profile.isBuyer }, businessType: before.profile.businessType } : null,
        after: { roles: dto.roles, businessType: dto.businessType },
        reason: 'Setup details saved',
        summary: 'Sell More details saved',
      });
    });
    return this.view(caller);
  }

  /** Accepts the terms and sends the business for approval. Also used to accept a new version of the terms later. */
  async submit(caller: SellMoreCaller, dto: SellMoreSubmitDto, req: SellMoreRequest, actor: ModuleSwitchActor) {
    this.access.requireHeadOffice(caller);
    const now = this.clock.now();
    const market = await this.settings.market(await this.settings.marketCodeFor(caller.organisationId), now);
    if (dto.termsVersion !== market.settings.termsVersion) {
      throw sellMoreError('TERMS_REQUIRED', 'The terms have changed. Read the current version and accept it.', { termsVersion: market.settings.termsVersion });
    }
    const org = await this.prisma.organisation.findUniqueOrThrow({ where: { id: caller.organisationId }, select: { name: true } });
    await this.tx.once(req, caller.organisationId, 'setup.submit', dto, async (tx) => {
      await tx.organisationVerification.upsert({ where: { organisationId: caller.organisationId }, create: { organisationId: caller.organisationId }, update: {} });
      await tx.$queryRaw`SELECT "id" FROM "organisation_verifications" WHERE "organisationId" = ${caller.organisationId} FOR UPDATE`;
      const b = await this.access.business(caller.organisationId, tx);
      if (b.status === SellMoreVerificationStatus.SUSPENDED) throw sellMoreError('SUSPENDED');
      const steps = this.steps(b, { orgName: org.name, hasCard: true, invoiced: false, termsVersion: market.settings.termsVersion });
      const missing = steps.filter((s) => s.state === 'TO_DO' && s.key !== 'TERMS').map((s) => s.key);
      if (!b.profile || missing.length) throw sellMoreError('WRONG_STATUS', 'Finish the steps above first.', { missing });

      const needsReview = b.status !== SellMoreVerificationStatus.APPROVED;
      const addsSelling = !needsReview && b.profile.isSeller && !b.profile.sellerApprovedAt;
      await tx.sellMoreProfile.update({
        where: { organisationId: caller.organisationId },
        data: {
          termsVersion: dto.termsVersion,
          termsAcceptedAt: now,
          termsAcceptedByUserId: caller.userId,
          ...(needsReview || addsSelling ? { submittedAt: now, submittedByUserId: caller.userId } : {}),
          ...(needsReview ? { reason: null } : {}),
        },
      });
      if (needsReview) {
        await tx.organisationVerification.update({ where: { organisationId: caller.organisationId }, data: { sellMoreStatus: SellMoreVerificationStatus.PENDING } });
      }
      await adminAudit(tx, actor, {
        organisationId: caller.organisationId,
        area: AuditArea.SELL_MORE,
        action: needsReview ? 'sell_more.submitted' : 'sell_more.terms_accepted',
        entityType: 'Organisation',
        entityId: caller.organisationId,
        entityLabel: org.name,
        before: { status: b.status },
        after: { status: needsReview ? SellMoreVerificationStatus.PENDING : b.status, termsVersion: dto.termsVersion },
        reason: 'Terms accepted',
        summary: needsReview ? 'Sent to Saveful for approval' : 'Accepted the Sell More terms',
      });
      return String(caller.organisationId);
    });
    return this.view(caller);
  }

  // ─── Permissions (R-SM-PER-01) ───────────────────────────────────────────

  async members(caller: SellMoreCaller) {
    this.access.requireHeadOfficeView(caller);
    const rows = await this.prisma.orgMemeberShip.findMany({
      where: {
        organisationId: caller.organisationId,
        user: { isActive: true, siteAccesses: { none: { organisationId: caller.organisationId, siteRole: SiteRole.DRIVER } } },
      },
      select: {
        userId: true,
        orgRole: true,
        enterpriseRole: true,
        canSell: true,
        canBuy: true,
        user: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            siteAccesses: { where: { organisationId: caller.organisationId }, orderBy: { id: 'asc' }, select: { siteRole: true, site: { select: { name: true, organisationName: true } } } },
          },
        },
      },
      orderBy: [{ user: { firstName: 'asc' } }, { id: 'asc' }],
    });
    return {
      rows: rows.map((m) => {
        const locked = isHeadOffice(m) || m.enterpriseRole === EnterpriseRole.ENTERPRISE_ADMIN;
        const head = isHeadOffice(m);
        const sites = m.user.siteAccesses;
        return {
          userId: m.userId,
          name: `${m.user.firstName} ${m.user.lastName}`.trim() || m.user.email,
          role: roleLabel(m, sites[0]?.siteRole ?? null),
          siteName: head || !sites.length ? null : sites.length === 1 ? (sites[0].site.name ?? sites[0].site.organisationName) : `${sites.length} sites`,
          canSell: head || (!locked && m.canSell),
          canBuy: head || (!locked && m.canBuy),
          locked,
        };
      }),
    };
  }

  async setMember(caller: SellMoreCaller, userId: number, dto: SellMoreMemberDto, actor: ModuleSwitchActor) {
    this.access.requireHeadOffice(caller);
    await this.tx.run(async (tx) => {
      const m = await tx.orgMemeberShip.findUnique({
        where: { userId_organisationId: { userId, organisationId: caller.organisationId } },
        select: { orgRole: true, enterpriseRole: true, canSell: true, canBuy: true, user: { select: { firstName: true, lastName: true } } },
      });
      if (!m) throw sellMoreError('NOT_FOUND');
      if (isHeadOffice(m) || m.enterpriseRole === EnterpriseRole.ENTERPRISE_ADMIN) {
        throw sellMoreError('NO_PERMISSION', 'This person’s permissions come from their role and can’t be changed here.');
      }
      await tx.orgMemeberShip.update({ where: { userId_organisationId: { userId, organisationId: caller.organisationId } }, data: { canSell: dto.canSell, canBuy: dto.canBuy } });
      await adminAudit(tx, actor, {
        organisationId: caller.organisationId,
        area: AuditArea.SELL_MORE,
        action: 'sell_more.member_permissions',
        entityType: 'User',
        entityId: userId,
        entityLabel: `${m.user.firstName} ${m.user.lastName}`.trim(),
        before: { canSell: m.canSell, canBuy: m.canBuy },
        after: { canSell: dto.canSell, canBuy: dto.canBuy },
        reason: 'Changed by head office',
        summary: `Sell More permissions changed for ${`${m.user.firstName} ${m.user.lastName}`.trim()}`,
      });
    });
    const { rows } = await this.members(caller);
    const row = rows.find((r) => r.userId === userId);
    if (!row) throw sellMoreError('NOT_FOUND');
    return row;
  }

  // ─── Card (the same one Savers saves) ────────────────────────────────────

  cardSetup(caller: SellMoreCaller) {
    this.access.requireHeadOffice(caller);
    return this.cards.setup(caller.organisationId);
  }

  card(caller: SellMoreCaller) {
    this.access.requireHeadOfficeView(caller);
    return this.cards.get(caller.organisationId);
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  steps(b: BusinessState, x: { orgName: string; hasCard: boolean; invoiced: boolean; termsVersion: string | null }): Step[] {
    const p = b.profile;
    const seller = p?.isSeller ?? false;
    const contact = Boolean(p?.contactName && p.contactPhone && p.contactEmail);
    const abn = b.verification?.abnStatus === AbnStatus.VALID;
    const step = (key: StepKey, done: boolean, message: string): Step => ({ key, state: done ? 'DONE' : 'TO_DO', message: done ? null : message });
    const skip = (key: StepKey, message: string): Step => ({ key, state: 'NOT_NEEDED', message });
    return [
      step(
        'BUSINESS_DETAILS',
        contact && abn && x.orgName.trim().length > 0,
        b.verification?.abn && !abn ? 'Check your ABN. It should have 11 digits.' : 'Add your ABN and a contact person.',
      ),
      step('BUSINESS_TYPE', Boolean(p?.businessType && (p.isSeller || p.isBuyer)), 'Choose what your business does.'),
      seller ? step('FOOD_REGISTRATION', this.access.registrations(b).length > 0, 'Add your food business registration for each state you sell from.') : skip('FOOD_REGISTRATION', 'Only needed to sell.'),
      !seller
        ? skip('PAYMENT_CARD', 'Buyers don’t pay Saveful.')
        : x.invoiced
          ? skip('PAYMENT_CARD', 'Your fees are on a monthly invoice.')
          : step('PAYMENT_CARD', x.hasCard, 'Save a card for Saveful’s fees.'),
      step('TERMS', Boolean(x.termsVersion && p?.termsVersion === x.termsVersion), 'Read and accept the Sell More terms.'),
    ];
  }

  private maySubmit(b: BusinessState, steps: Step[]): boolean {
    const ready = steps.every((s) => s.state !== 'TO_DO' || s.key === 'TERMS' || s.key === 'PAYMENT_CARD');
    if (!ready) return false;
    if (b.status === SellMoreVerificationStatus.NONE || b.status === SellMoreVerificationStatus.REJECTED) return true;
    const termsOpen = steps.some((s) => s.key === 'TERMS' && s.state === 'TO_DO');
    const sellingOpen = Boolean(b.profile?.isSeller && !b.profile.sellerApprovedAt && b.status === SellMoreVerificationStatus.APPROVED);
    return termsOpen || sellingOpen;
  }

  private async marketOrNull(code: string | null, at: Date): Promise<SellMoreMarket | null> {
    try {
      return await this.settings.market(code, at);
    } catch (err) {
      if (err instanceof SellMoreException) return null;
      throw err;
    }
  }
}

function isHeadOffice(m: { orgRole: OrgRole; enterpriseRole: EnterpriseRole | null }): boolean {
  if (m.enterpriseRole) return m.enterpriseRole === EnterpriseRole.SUPER_ADMIN;
  return m.orgRole === OrgRole.SUPER_ADMIN || m.orgRole === OrgRole.ORG_ADMIN;
}

function roleLabel(m: { orgRole: OrgRole; enterpriseRole: EnterpriseRole | null }, siteRole: SiteRole | null): string {
  if (m.enterpriseRole) {
    const text = m.enterpriseRole.replace(/_/g, ' ').toLowerCase();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  if (isHeadOffice(m)) return 'Head office';
  return siteRole === SiteRole.SITE_ADMIN ? 'Site admin' : 'Staff';
}

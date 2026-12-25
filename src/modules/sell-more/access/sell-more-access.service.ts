import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AbnStatus, ModuleKey, OrganisationVerification, OrgType, Prisma, SellMoreProfile, SellMoreVerificationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { ModuleAccessService } from '../../marketplace-core/modules/module-access.service';
import { SiteAdminScope } from '../../savers/issues/site-admin-scope';
import { ProductAccessPolicy, ProductCaller } from '../../savers/products/product-access';
import { SellMoreErrorKey, sellMoreError } from '../sell-more.errors';

/** R-SM-PER-03: anyone else gets 404. */
const ALLOWED_ORG_TYPES: readonly OrgType[] = [OrgType.BUSINESS_SINGLE, OrgType.BUSINESS_MULTI, OrgType.FARMER_PRODUCER];

/** The signed-in person: what they may do, whatever the state of their business. */
export interface SellMoreCaller extends ProductCaller {
  /** Head office, or `canSell` on their membership */
  maySell: boolean;
  mayBuy: boolean;
  /** Recalls: head office, or a site admin for their own sites (SPEC §2) */
  mayRecall: boolean;
}

/** The business: whether it may trade at all. */
export interface BusinessState {
  organisationId: number;
  status: SellMoreVerificationStatus;
  profile: SellMoreProfile | null;
  verification: OrganisationVerification | null;
  moduleOn: boolean;
}

type Db = PrismaService | Prisma.TransactionClient;

/**
 * The one place that answers "may this person see, sell or buy, and at which sites?" (SPEC §2, §3). Every Sell More
 * service uses it. Anything out of reach is SELL_MORE_NOT_FOUND, so an id never proves that something exists.
 */
@Injectable()
export class SellMoreAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductAccessPolicy,
    private readonly modules: ModuleAccessService,
    private readonly siteAdmins: SiteAdminScope,
  ) {}

  async caller(user: Jwtpayload): Promise<SellMoreCaller> {
    let base: ProductCaller;
    try {
      base = await this.products.resolve(user);
    } catch (err) {
      if (err instanceof NotFoundException || err instanceof ForbiddenException) throw sellMoreError('NOT_FOUND');
      throw err;
    }
    const member = await this.prisma.orgMemeberShip.findUnique({
      where: { userId_organisationId: { userId: base.userId, organisationId: base.organisationId } },
      select: { canSell: true, canBuy: true, organisation: { select: { organizationType: true } } },
    });
    if (!member || !ALLOWED_ORG_TYPES.includes(member.organisation.organizationType)) throw sellMoreError('NOT_FOUND');
    const managed = base.isHeadOffice || base.viewOnly ? null : await this.siteAdmins.managedSites(base);
    return {
      ...base,
      maySell: base.isHeadOffice || (!base.viewOnly && member.canSell),
      mayBuy: base.isHeadOffice || (!base.viewOnly && member.canBuy),
      mayRecall: !base.viewOnly && (managed === null || managed.length > 0),
    };
  }

  // ─── The person ──────────────────────────────────────────────────────────

  requireHeadOffice(caller: SellMoreCaller): void {
    if (caller.viewOnly) throw sellMoreError('VIEW_ONLY');
    if (!caller.isHeadOffice) throw sellMoreError('NO_PERMISSION');
  }

  /** Reading head-office information (setup, members, fees): head office and the view-only Enterprise Admin. */
  requireHeadOfficeView(caller: SellMoreCaller): void {
    if (!caller.isHeadOffice && !caller.viewOnly) throw sellMoreError('NO_PERMISSION');
  }

  requireView(caller: SellMoreCaller, side: 'SELLER' | 'BUYER'): void {
    if (caller.viewOnly || (side === 'SELLER' ? caller.maySell : caller.mayBuy)) return;
    throw sellMoreError('NO_PERMISSION');
  }

  requirePerson(caller: SellMoreCaller, side: 'SELLER' | 'BUYER'): void {
    if (caller.viewOnly) throw sellMoreError('VIEW_ONLY');
    if (!(side === 'SELLER' ? caller.maySell : caller.mayBuy)) throw sellMoreError('NO_PERMISSION');
  }

  inReach(caller: SellMoreCaller, siteId: number): boolean {
    return caller.reach === null || caller.reach.includes(siteId);
  }

  /** The site belongs to the caller's organisation, is open and is in reach. */
  async requireSite(caller: SellMoreCaller, siteId: number, db: Db = this.prisma) {
    const site = await db.site.findFirst({ where: { id: siteId, organisationId: caller.organisationId } });
    if (!site || !site.isActive || !this.inReach(caller, siteId)) throw sellMoreError('NOT_FOUND', null, { siteId });
    return site;
  }

  /** Prisma filter for `siteId` columns: one asked-for site, or everything in reach. */
  async siteFilter(caller: SellMoreCaller, siteId?: number): Promise<number | { in: number[] } | undefined> {
    if (siteId !== undefined) {
      const own = await this.prisma.site.findFirst({ where: { id: siteId, organisationId: caller.organisationId }, select: { id: true } });
      if (!own || !this.inReach(caller, siteId)) throw sellMoreError('NOT_FOUND', null, { siteId });
      return siteId;
    }
    return caller.reach === null ? undefined : { in: caller.reach };
  }

  /** Recalls and reports: head office, or a site admin for their own sites (SPEC §2). null = every site. */
  async managedSites(caller: SellMoreCaller): Promise<number[] | null> {
    const sites = await this.siteAdmins.managedSites(caller);
    if (sites !== null && sites.length === 0) throw sellMoreError('NO_PERMISSION');
    return sites;
  }

  // ─── The business ────────────────────────────────────────────────────────

  async business(organisationId: number, db: Db = this.prisma): Promise<BusinessState> {
    const verification = await db.organisationVerification.findUnique({ where: { organisationId } });
    const profile = await db.sellMoreProfile.findUnique({ where: { organisationId } });
    return {
      organisationId,
      status: verification?.sellMoreStatus ?? SellMoreVerificationStatus.NONE,
      profile,
      verification,
      moduleOn: await this.modules.isOrgEffective(organisationId, ModuleKey.SELL_MORE, db),
    };
  }

  /** Why the business may not buy, or null (R-SM-VER-03/04). */
  buyBlocker(b: BusinessState): SellMoreErrorKey | null {
    if (b.status === SellMoreVerificationStatus.SUSPENDED) return 'SUSPENDED';
    if (b.status !== SellMoreVerificationStatus.APPROVED) return 'NOT_APPROVED';
    return null;
  }

  /** Why the business may not work as a seller, or null. A buyer that adds selling waits for a second approval. */
  sellBlocker(b: BusinessState): SellMoreErrorKey | null {
    const base = this.buyBlocker(b);
    if (base) return base;
    if (!b.profile?.isSeller || !b.profile.sellerApprovedAt) return 'NOT_APPROVED';
    return b.moduleOn ? null : 'MODULE_OFF';
  }

  async requireBuyer(organisationId: number, db: Db = this.prisma): Promise<BusinessState> {
    const b = await this.business(organisationId, db);
    const blocker = this.buyBlocker(b);
    if (blocker) throw sellMoreError(blocker);
    return b;
  }

  async requireSeller(organisationId: number, db: Db = this.prisma): Promise<BusinessState> {
    const b = await this.business(organisationId, db);
    const blocker = this.sellBlocker(b);
    if (blocker) throw sellMoreError(blocker);
    return b;
  }

  abnValid(b: BusinessState): boolean {
    return b.verification?.abnStatus === AbnStatus.VALID;
  }

  /** Food registration numbers by state, as stored on the verification record (shared with Savers). */
  registrations(b: BusinessState): { state: string; number: string }[] {
    const raw = b.verification?.foodRegistrations;
    return Array.isArray(raw) ? (raw as unknown as { state: string; number: string }[]) : [];
  }
}

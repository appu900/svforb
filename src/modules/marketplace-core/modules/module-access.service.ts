import { Injectable, Optional } from '@nestjs/common';
import { ModuleKey, ModuleScope, PlatformRole, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { SubscriptionAccessService } from '../../subscriptions/services/subscription-access.service';
import { isPlanModule } from '../../subscriptions/subscription.constants';
import { SaversClock } from '../../savers/savers-clock';

/** S16: a site switch is on when enabled and not past its scheduled switch-off (`offFrom`). */
export function siteSwitchOn(row: { enabled: boolean; offFrom?: Date | null } | null | undefined, now: Date): boolean {
  if (!row) return true;
  if (!row.enabled) return false;
  return !(row.offFrom && row.offFrom.getTime() <= now.getTime());
}

export interface OrgModuleState {
  organisationId: number;
  /** Org-level state in effect (switch ∧ plan for MFC/CONNECT ∧ def active). */
  org: Record<ModuleKey, boolean>;
  /** Site switches; true = not off. */
  sites: {
    siteId: number;
    name: string | null;
    modules: Record<ModuleKey, boolean>;
    /** S16: paid modules switched off mid-month, still on until this instant (ISO). */
    offFrom: Partial<Record<ModuleKey, string>>;
  }[];
}

/**
 * Is a module in effect at a site (R-MOD-02)?
 *   org switch on  ∧  site switch not off  ∧  (MFC/CONNECT only) the plan entitles it.
 * - A missing site row means "not off".
 * - A missing org row: MFC/CONNECT follow the plan (so plan changes keep working); SAVERS/SELL_MORE are off.
 * - ORG-scope modules (SELL_MORE) ignore site switches.
 * Existing plan gating (@RequiresModule, SubscriptionInterceptor) is not changed by this.
 */
@Injectable()
export class ModuleAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionAccessService,
    @Optional() private readonly clock: SaversClock = new SaversClock(),
  ) {}

  async isEffective(siteId: number, module: ModuleKey): Promise<boolean> {
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: { organisationId: true },
    });
    if (!site) return false;

    const [def, orgRow, siteRow] = await Promise.all([
      this.prisma.productModuleDef.findUnique({ where: { key: module } }),
      this.prisma.orgModule.findUnique({
        where: { organisationId_module: { organisationId: site.organisationId, module } },
      }),
      this.prisma.siteModule.findUnique({ where: { siteId_module: { siteId, module } } }),
    ]);
    if (!def?.isActive) return false;

    const planModule = isPlanModule(module);
    const planAllows = planModule ? await this.planEntitles(site.organisationId, module) : true;
    if (!planAllows) return false;

    const orgOn = orgRow ? orgRow.enabled : planModule;
    if (!orgOn) return false;
    if (def.scope === ModuleScope.ORG) return true;
    return siteSwitchOn(siteRow, this.clock.now());
  }

  /** Is a module in effect for the organisation as a whole? For ORG-scope modules (SELL_MORE), which have no site switch. */
  async isOrgEffective(organisationId: number, module: ModuleKey, tx?: Prisma.TransactionClient): Promise<boolean> {
    // Pass `tx` inside a transaction, so it never waits for a second connection. One query after another for that reason.
    const db = tx ?? this.prisma;
    const def = await db.productModuleDef.findUnique({ where: { key: module } });
    const row = await db.orgModule.findUnique({ where: { organisationId_module: { organisationId, module } } });
    if (!def?.isActive) return false;
    if (!isPlanModule(module)) return row?.enabled === true;
    if (row && !row.enabled) return false;
    return this.planEntitles(organisationId, module);
  }

  /**
   * Every module for one organisation in one go (D06/D07 screens, fee preview). Same rules as isEffective:
   * `org` is the org-level state in effect (switch, plan for MFC/CONNECT, def active); `sites[].modules` are the
   * site switches (a missing row = not off). A module is on at a site when `org[m] && sites[i].modules[m]`,
   * except ORG-scope modules, whose site value is always true.
   */
  async orgState(organisationId: number, siteIds?: readonly number[] | null): Promise<OrgModuleState> {
    const [defs, orgRows, sites] = await Promise.all([
      this.prisma.productModuleDef.findMany(),
      this.prisma.orgModule.findMany({ where: { organisationId } }),
      this.prisma.site.findMany({
        where: { organisationId, ...(siteIds ? { id: { in: [...siteIds] } } : {}) },
        select: { id: true, name: true, organisationName: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    const siteRows = sites.length
      ? await this.prisma.siteModule.findMany({ where: { siteId: { in: sites.map((s) => s.id) } } })
      : [];

    const ent = await this.planEntitlements(organisationId);
    const org = {} as Record<ModuleKey, boolean>;
    for (const key of Object.values(ModuleKey)) {
      const def = defs.find((d) => d.key === key);
      const row = orgRows.find((r) => r.module === key);
      const planModule = isPlanModule(key);
      const planAllows = planModule ? ent(key as 'MFC' | 'CONNECT') : true;
      org[key] = Boolean(def?.isActive) && planAllows && (row ? row.enabled : planModule);
    }

    const orgScoped = new Set(defs.filter((d) => d.scope === ModuleScope.ORG).map((d) => d.key));
    const now = this.clock.now();
    return {
      organisationId,
      org,
      sites: sites.map((site) => {
        const modules = {} as Record<ModuleKey, boolean>;
        const offFrom: Partial<Record<ModuleKey, string>> = {};
        for (const key of Object.values(ModuleKey)) {
          const row = siteRows.find((r) => r.siteId === site.id && r.module === key);
          modules[key] = orgScoped.has(key) ? true : siteSwitchOn(row, now);
          if (modules[key] && row?.offFrom && !orgScoped.has(key)) offFrom[key] = row.offFrom.toISOString();
        }
        return { siteId: site.id, name: site.name ?? site.organisationName ?? null, modules, offFrom };
      }),
    };
  }

  /** One entitlement lookup, reused for both plan modules. */
  private async planEntitlements(organisationId: number): Promise<(m: 'MFC' | 'CONNECT') => boolean> {
    const [mfc, connect] = await Promise.all([
      this.planEntitles(organisationId, 'MFC'),
      this.planEntitles(organisationId, 'CONNECT'),
    ]);
    return (m) => (m === 'MFC' ? mfc : connect);
  }

  private async planEntitles(organisationId: number, module: 'MFC' | 'CONNECT'): Promise<boolean> {
    const org = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { organizationType: true },
    });
    if (!org) return false;
    // Same entitlement logic the existing plan gating uses, for this organisation.
    const caller: Jwtpayload = {
      sub: 0,
      email: '',
      platformRole: PlatformRole.ORG_USER,
      orgId: organisationId,
      orgType: org.organizationType,
    };
    const ent = await this.subscriptions.getEntitlements(caller);
    return !ent.billingRequired || ent.modules.includes(module);
  }
}

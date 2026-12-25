import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditArea, BillingModel, ModuleKey, ModuleScope, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { forbiddenSite } from '../../savers/savers.errors';
import { SaversClock } from '../../savers/savers-clock';
import { MarketSettingsService } from '../markets/market-settings.service';
import { firstDayOfNextMonth } from './fee-preview';

/** Paid per site under module billing (S16). SAVERS is commission only; SELL_MORE is charged by Sell More itself. */
export const PAID_SITE_MODULES: readonly ModuleKey[] = [ModuleKey.MFC, ModuleKey.CONNECT];
/** Used when an organisation has no timezone (AU is the launch market). Same as the Savers fallback. */
const FALLBACK_TIMEZONE = 'Australia/Melbourne';

export interface ModuleSwitchActor {
  userId: number | null;
  name: string;
  email: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ModuleSwitchChanges {
  org?: Partial<Record<ModuleKey, boolean>>;
  sites?: { siteId: number; module: ModuleKey; enabled: boolean }[];
}

export interface AppliedSwitch {
  level: 'ORG' | 'SITE';
  siteId: number | null;
  module: ModuleKey;
  before: boolean | null;
  after: boolean;
  /** S16 (MODULES orgs): a paid module switched off stays on until this instant (1st of next month, ISO). */
  offFrom?: string | null;
  /** S16: a scheduled switch-off was cancelled (already paid this month, so nothing is charged again). */
  cancelledSwitchOff?: boolean;
}

export interface ModuleSwitchResult {
  applied: AppliedSwitch[];
  /** S16: how the organisation is billed (MODULES: paid switch-offs wait for the 1st). */
  billingModel?: BillingModel;
  /** S16 (MODULES): amount invoiced now for modules switched on (prorated rest of the month), minor units. */
  chargedNowMinor?: number;
  /** Sites where Savers was in effect before and is not now (R-MOD-04 hook ran for these). */
  saversSwitchedOffSiteIds: number[];
}

/** S16: runs after the switch transaction commits (module billing sync). Never fails the switch. */
export type AfterModuleSwitchHandler = (
  organisationId: number,
  result: ModuleSwitchResult,
) => Promise<{ chargedNowMinor?: number } | void>;

/** Runs inside the switch transaction when Savers stops being in effect at sites (R-MOD-04). */
export interface SaversSwitchedOffHandler {
  onSaversSwitchedOff(
    tx: Prisma.TransactionClient,
    event: {
      organisationId: number;
      siteIds: number[];
      actor: ModuleSwitchActor;
      reason: string | null;
      /** Effects to run after the switch transaction commits (sockets, queues). */
      afterCommit: (() => void | Promise<void>)[];
    },
  ): Promise<void>;
}

/** Runs inside the switch transaction when Sell More stops being in effect for an organisation. */
export interface SellMoreSwitchedOffHandler {
  onSellMoreSwitchedOff(
    tx: Prisma.TransactionClient,
    event: {
      organisationId: number;
      actor: ModuleSwitchActor;
      reason: string | null;
      /** Effects to run after the switch transaction commits (sockets, queues). */
      afterCommit: (() => void | Promise<void>)[];
    },
  ): Promise<void>;
  /** The same, when it comes back on. */
  onSellMoreSwitchedOn(
    tx: Prisma.TransactionClient,
    event: { organisationId: number; actor: ModuleSwitchActor; reason: string | null; afterCommit: (() => void | Promise<void>)[] },
  ): Promise<void>;
}

export const MODULE_AUDIT_ACTION = {
  ORG_SWITCHED: 'module.org_switched',
  SITE_SWITCHED: 'module.site_switched',
  /** S16: a paid module switched off for the 1st of next month (MODULES orgs). */
  SITE_SWITCH_OFF_SCHEDULED: 'module.site_switch_off_scheduled',
  SITE_SWITCH_OFF_CANCELLED: 'module.site_switch_off_cancelled',
} as const;

/**
 * Applies module switches for one organisation (R-MOD-02/03/04), used by PB3's HTTP layer.
 * One transaction: switches, one AuditLog(area MODULES) row per real change (who/when/before/after),
 * and the Savers-off hook. A site of another organisation is reported as not found.
 * Authorisation (who may switch) is the caller's job (PB3 guards).
 */
@Injectable()
export class ModuleSwitchService {
  private readonly logger = new Logger(ModuleSwitchService.name);
  private readonly saversOffHandlers: SaversSwitchedOffHandler[] = [];
  private readonly sellMoreOffHandlers: SellMoreSwitchedOffHandler[] = [];
  private readonly afterHandlers: AfterModuleSwitchHandler[] = [];

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly markets?: MarketSettingsService,
    @Optional() private readonly clock: SaversClock = new SaversClock(),
  ) {}

  /** S16 registers module billing here; it runs after commit and its errors are logged, never thrown. */
  registerAfterSwitchHandler(handler: AfterModuleSwitchHandler): void {
    this.afterHandlers.push(handler);
  }

  /** S5 registers the listing pauser here (LIVE/SCHEDULED → PAUSED, reason MODULE_OFF). */
  registerSaversSwitchedOffHandler(handler: SaversSwitchedOffHandler): void {
    this.saversOffHandlers.push(handler);
  }

  /** SM4 registers the Sell More listing pauser here. */
  registerSellMoreSwitchedOffHandler(handler: SellMoreSwitchedOffHandler): void {
    this.sellMoreOffHandlers.push(handler);
  }

  async apply(
    organisationId: number,
    changes: ModuleSwitchChanges,
    actor: ModuleSwitchActor,
    reason?: string | null,
  ): Promise<ModuleSwitchResult> {
    // Absent keys (incl. DTO fields left undefined) are "no change".
    const orgChanges = (Object.entries(changes.org ?? {}) as [ModuleKey, boolean | undefined][]).filter(
      (e): e is [ModuleKey, boolean] => e[1] !== undefined,
    );
    const siteChanges = changes.sites ?? [];
    const why = reason?.trim() || null;
    const now = this.clock.now();
    const afterCommit: (() => void | Promise<void>)[] = [];

    const result: ModuleSwitchResult = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organisation.findUnique({
        where: { id: organisationId },
        select: { id: true, billingModel: true },
      });
      if (!org) throw new NotFoundException('Organisation not found');
      const modulesBilling = org.billingModel === BillingModel.MODULES;
      // S16: a paid module switched off under module billing stays on (already paid) until the 1st of next month.
      const offFromAt = modulesBilling ? await this.nextMonthStart(organisationId, now) : null;

      const defs = new Map((await tx.productModuleDef.findMany()).map((d) => [d.key, d]));
      for (const [module] of orgChanges) this.assertModule(defs, module);
      for (const c of siteChanges) {
        const def = this.assertModule(defs, c.module);
        if (def.scope === ModuleScope.ORG) {
          throw new BadRequestException(`${c.module} is switched for the whole organisation, not per site`);
        }
        if (!Number.isInteger(c.siteId)) throw new BadRequestException('siteId must be an integer');
        if (typeof c.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
      }
      for (const [, enabled] of orgChanges) {
        if (typeof enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
      }

      // Every site of the org: needed for the Savers-off hook and to scope site changes to this org.
      const sites = await tx.site.findMany({
        where: { organisationId },
        select: { id: true, name: true, organisationName: true },
      });
      const siteById = new Map(sites.map((s) => [s.id, s]));
      for (const c of siteChanges) {
        if (!siteById.has(c.siteId)) throw forbiddenSite({ siteId: c.siteId });
      }

      const saversBefore = await this.saversInEffect(tx, organisationId, sites.map((s) => s.id));
      const applied: AppliedSwitch[] = [];

      for (const [module, enabled] of orgChanges) {
        const existing = await tx.orgModule.findUnique({
          where: { organisationId_module: { organisationId, module } },
        });
        if (offFromAt && PAID_SITE_MODULES.includes(module)) {
          // Module billing: the organisation switch fans out to every site, so each site keeps what it paid for.
          const orgOn = existing ? existing.enabled : false;
          if (!enabled) {
            if (!orgOn) continue;
            for (const site of sites) {
              await this.siteSwitch(tx, organisationId, actor, why, now, offFromAt, applied, siteById, {
                siteId: site.id,
                module,
                enabled: false,
              });
            }
            continue;
          }
          if (orgOn) {
            // Already on: cancel any pending switch-offs.
            for (const site of sites) {
              await this.siteSwitch(tx, organisationId, actor, why, now, offFromAt, applied, siteById, {
                siteId: site.id,
                module,
                enabled: true,
                onlyCancel: true,
              });
            }
            continue;
          }
        }
        const before = existing?.enabled ?? null;
        // Unchanged: the row stays as it is, because its date says since when the module is on or off.
        if (before === enabled) continue;
        await tx.orgModule.upsert({
          where: { organisationId_module: { organisationId, module } },
          create: { organisationId, module, enabled, updatedByUserId: actor.userId },
          update: { enabled, updatedByUserId: actor.userId },
        });
        applied.push({ level: 'ORG', siteId: null, module, before, after: enabled });
        await this.audit(tx, organisationId, actor, {
          action: MODULE_AUDIT_ACTION.ORG_SWITCHED,
          entityType: 'Organisation',
          entityId: organisationId,
          entityLabel: null,
          module,
          before,
          after: enabled,
          reason: why,
          summary: `${module} switched ${enabled ? 'on' : 'off'} for the organisation`,
        });
      }

      for (const c of siteChanges) {
        if (offFromAt && PAID_SITE_MODULES.includes(c.module)) {
          await this.siteSwitch(tx, organisationId, actor, why, now, offFromAt, applied, siteById, c);
          continue;
        }
        const existing = await tx.siteModule.findUnique({
          where: { siteId_module: { siteId: c.siteId, module: c.module } },
        });
        const before = existing?.enabled ?? null;
        if (before === c.enabled) continue;
        await tx.siteModule.upsert({
          where: { siteId_module: { siteId: c.siteId, module: c.module } },
          create: { siteId: c.siteId, module: c.module, enabled: c.enabled, updatedByUserId: actor.userId },
          update: { enabled: c.enabled, updatedByUserId: actor.userId },
        });
        const site = siteById.get(c.siteId);
        const label = site?.name ?? site?.organisationName ?? null;
        applied.push({ level: 'SITE', siteId: c.siteId, module: c.module, before, after: c.enabled });
        await this.audit(tx, organisationId, actor, {
          action: MODULE_AUDIT_ACTION.SITE_SWITCHED,
          entityType: 'Site',
          entityId: c.siteId,
          entityLabel: label,
          module: c.module,
          before,
          after: c.enabled,
          reason: why,
          summary: `${c.module} switched ${c.enabled ? 'on' : 'off'} at ${label ?? `site ${c.siteId}`}`,
        });
      }

      const saversAfter = await this.saversInEffect(tx, organisationId, sites.map((s) => s.id));
      const saversSwitchedOffSiteIds = sites
        .map((s) => s.id)
        .filter((id) => saversBefore.has(id) && !saversAfter.has(id));

      if (saversSwitchedOffSiteIds.length) {
        for (const handler of this.saversOffHandlers) {
          await handler.onSaversSwitchedOff(tx, {
            organisationId,
            siteIds: saversSwitchedOffSiteIds,
            actor,
            reason: why,
            afterCommit,
          });
        }
        this.logger.log(`Savers switched off org=${organisationId} sites=${saversSwitchedOffSiteIds.join(',')}`);
      }

      if (applied.some((a) => a.level === 'ORG' && a.module === ModuleKey.SELL_MORE && !a.before && a.after)) {
        for (const handler of this.sellMoreOffHandlers) {
          await handler.onSellMoreSwitchedOn(tx, { organisationId, actor, reason: why, afterCommit });
        }
      }
      if (applied.some((a) => a.level === 'ORG' && a.module === ModuleKey.SELL_MORE && a.before === true && !a.after)) {
        for (const handler of this.sellMoreOffHandlers) {
          await handler.onSellMoreSwitchedOff(tx, { organisationId, actor, reason: why, afterCommit });
        }
        this.logger.log(`Sell More switched off org=${organisationId}`);
      }

      return { applied, saversSwitchedOffSiteIds, billingModel: org.billingModel };
    });

    for (const effect of afterCommit) {
      try {
        await effect();
      } catch (err) {
        this.logger.warn(`Module switch after-commit effect failed for org=${organisationId}: ${(err as Error).message}`);
      }
    }

    if (result.applied.length) {
      for (const handler of this.afterHandlers) {
        try {
          const extra = await handler(organisationId, result);
          if (extra?.chargedNowMinor !== undefined) {
            result.chargedNowMinor = (result.chargedNowMinor ?? 0) + extra.chargedNowMinor;
          }
        } catch (err) {
          this.logger.error(`After-switch handler failed for org=${organisationId}: ${(err as Error).message}`);
        }
      }
    }
    return result;
  }

  /**
   * One paid-module site switch for a MODULES organisation (S16, client rule Q2):
   * - off → stays on until `offFromAt` (no refund); the sweep then sets enabled = false.
   * - on while a switch-off is pending → the switch-off is cancelled (already paid this month).
   * - on from off → on now (billing charges the rest of the month).
   */
  private async siteSwitch(
    tx: Prisma.TransactionClient,
    organisationId: number,
    actor: ModuleSwitchActor,
    why: string | null,
    now: Date,
    offFromAt: Date,
    applied: AppliedSwitch[],
    siteById: Map<number, { id: number; name: string | null; organisationName: string }>,
    c: { siteId: number; module: ModuleKey; enabled: boolean; onlyCancel?: boolean },
  ): Promise<void> {
    const existing = await tx.siteModule.findUnique({
      where: { siteId_module: { siteId: c.siteId, module: c.module } },
    });
    const pending = Boolean(existing?.enabled && existing.offFrom && existing.offFrom.getTime() > now.getTime());
    const onNow = !existing || (existing.enabled && !(existing.offFrom && existing.offFrom.getTime() <= now.getTime()));
    const site = siteById.get(c.siteId);
    const label = site?.name ?? site?.organisationName ?? null;
    const where = { siteId_module: { siteId: c.siteId, module: c.module } };

    if (!c.enabled) {
      if (!onNow || pending) return; // already off, or already switching off
      await tx.siteModule.upsert({
        where,
        create: { siteId: c.siteId, module: c.module, enabled: true, offFrom: offFromAt, updatedByUserId: actor.userId },
        update: { enabled: true, offFrom: offFromAt, updatedByUserId: actor.userId },
      });
      const offFrom = offFromAt.toISOString();
      applied.push({ level: 'SITE', siteId: c.siteId, module: c.module, before: true, after: false, offFrom });
      await this.audit(tx, organisationId, actor, {
        action: MODULE_AUDIT_ACTION.SITE_SWITCH_OFF_SCHEDULED,
        entityType: 'Site',
        entityId: c.siteId,
        entityLabel: label,
        module: c.module,
        before: true,
        after: false,
        reason: why,
        summary: `${c.module} switched off at ${label ?? `site ${c.siteId}`} from ${offFrom.slice(0, 10)} (paid until then)`,
        offFrom,
      });
      return;
    }

    if (pending) {
      await tx.siteModule.update({ where, data: { offFrom: null, updatedByUserId: actor.userId } });
      applied.push({ level: 'SITE', siteId: c.siteId, module: c.module, before: true, after: true, cancelledSwitchOff: true });
      await this.audit(tx, organisationId, actor, {
        action: MODULE_AUDIT_ACTION.SITE_SWITCH_OFF_CANCELLED,
        entityType: 'Site',
        entityId: c.siteId,
        entityLabel: label,
        module: c.module,
        before: true,
        after: true,
        reason: why,
        summary: `${c.module} switch-off cancelled at ${label ?? `site ${c.siteId}`}`,
      });
      return;
    }
    if (onNow || c.onlyCancel) return;

    await tx.siteModule.upsert({
      where,
      create: { siteId: c.siteId, module: c.module, enabled: true, updatedByUserId: actor.userId },
      update: { enabled: true, offFrom: null, updatedByUserId: actor.userId },
    });
    applied.push({ level: 'SITE', siteId: c.siteId, module: c.module, before: false, after: true });
    await this.audit(tx, organisationId, actor, {
      action: MODULE_AUDIT_ACTION.SITE_SWITCHED,
      entityType: 'Site',
      entityId: c.siteId,
      entityLabel: label,
      module: c.module,
      before: false,
      after: true,
      reason: why,
      summary: `${c.module} switched on at ${label ?? `site ${c.siteId}`}`,
    });
  }

  /** The 1st of next month, local midnight in the organisation's timezone. */
  async nextMonthStart(organisationId: number, now: Date): Promise<Date> {
    const tz = (await this.markets?.orgTimezone(organisationId)) ?? FALLBACK_TIMEZONE;
    return firstDayOfNextMonth(now, tz).at;
  }

  /**
   * S16 sweep: switch-offs whose date has come (`offFrom ≤ now`) become enabled = false. Access already treats them
   * as off; this makes the row say so. Idempotent; a batch at a time.
   */
  async applyDueSwitchOffs(limit = 500): Promise<number> {
    const now = this.clock.now();
    const due = await this.prisma.siteModule.findMany({
      where: { enabled: true, offFrom: { lte: now } },
      select: { id: true },
      take: limit,
      orderBy: { offFrom: 'asc' },
    });
    if (!due.length) return 0;
    const res = await this.prisma.siteModule.updateMany({
      where: { id: { in: due.map((d) => d.id) }, enabled: true, offFrom: { lte: now } },
      data: { enabled: false },
    });
    return res.count;
  }

  private assertModule(defs: Map<ModuleKey, { isActive: boolean; scope: ModuleScope }>, module: ModuleKey) {
    const def = defs.get(module);
    if (!def || !def.isActive) throw new BadRequestException(`Unknown module ${String(module)}`);
    return def;
  }

  /** Savers has no plan dependency: in effect where the org switch is on and the site switch is not off. */
  private async saversInEffect(
    tx: Prisma.TransactionClient,
    organisationId: number,
    siteIds: number[],
  ): Promise<Set<number>> {
    const orgRow = await tx.orgModule.findUnique({
      where: { organisationId_module: { organisationId, module: ModuleKey.SAVERS } },
    });
    if (!orgRow?.enabled || !siteIds.length) return new Set();
    const off = await tx.siteModule.findMany({
      where: { siteId: { in: siteIds }, module: ModuleKey.SAVERS, enabled: false },
      select: { siteId: true },
    });
    const offIds = new Set(off.map((r) => r.siteId));
    return new Set(siteIds.filter((id) => !offIds.has(id)));
  }

  private audit(
    tx: Prisma.TransactionClient,
    organisationId: number,
    actor: ModuleSwitchActor,
    entry: {
      action: string;
      entityType: string;
      entityId: number;
      entityLabel: string | null;
      module: ModuleKey;
      before: boolean | null;
      after: boolean;
      reason: string | null;
      summary: string;
      offFrom?: string;
    },
  ) {
    return tx.auditLog.create({
      data: {
        organisationId,
        actorUserId: actor.userId,
        actorName: actor.name,
        actorEmail: actor.email,
        area: AuditArea.MODULES,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        entityLabel: entry.entityLabel,
        previousValue: { module: entry.module, enabled: entry.before },
        newValue: {
          module: entry.module,
          enabled: entry.after,
          reason: entry.reason,
          ...(entry.offFrom ? { offFrom: entry.offFrom } : {}),
        },
        summary: entry.reason ? `${entry.summary} (${entry.reason})` : entry.summary,
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      },
    });
  }
}

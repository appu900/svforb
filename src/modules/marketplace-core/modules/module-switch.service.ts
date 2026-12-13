import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditArea, ModuleKey, ModuleScope, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { forbiddenSite } from '../../savers/savers.errors';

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
}

export interface ModuleSwitchResult {
  applied: AppliedSwitch[];
  /** Sites where Savers was in effect before and is not now (R-MOD-04 hook ran for these). */
  saversSwitchedOffSiteIds: number[];
}

/** Runs inside the switch transaction when Savers stops being in effect at sites (R-MOD-04). */
export interface SaversSwitchedOffHandler {
  onSaversSwitchedOff(
    tx: Prisma.TransactionClient,
    event: { organisationId: number; siteIds: number[]; actor: ModuleSwitchActor; reason: string | null },
  ): Promise<void>;
}

export const MODULE_AUDIT_ACTION = {
  ORG_SWITCHED: 'module.org_switched',
  SITE_SWITCHED: 'module.site_switched',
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

  constructor(private readonly prisma: PrismaService) {}

  /** S5 registers the listing pauser here (LIVE/SCHEDULED → PAUSED, reason MODULE_OFF). */
  registerSaversSwitchedOffHandler(handler: SaversSwitchedOffHandler): void {
    this.saversOffHandlers.push(handler);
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

    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organisation.findUnique({ where: { id: organisationId }, select: { id: true } });
      if (!org) throw new NotFoundException('Organisation not found');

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
        await tx.orgModule.upsert({
          where: { organisationId_module: { organisationId, module } },
          create: { organisationId, module, enabled, updatedByUserId: actor.userId },
          update: { enabled, updatedByUserId: actor.userId },
        });
        const before = existing?.enabled ?? null;
        if (before === enabled) continue;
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
        const existing = await tx.siteModule.findUnique({
          where: { siteId_module: { siteId: c.siteId, module: c.module } },
        });
        await tx.siteModule.upsert({
          where: { siteId_module: { siteId: c.siteId, module: c.module } },
          create: { siteId: c.siteId, module: c.module, enabled: c.enabled, updatedByUserId: actor.userId },
          update: { enabled: c.enabled, updatedByUserId: actor.userId },
        });
        const before = existing?.enabled ?? null;
        if (before === c.enabled) continue;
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
          });
        }
        this.logger.log(`Savers switched off org=${organisationId} sites=${saversSwitchedOffSiteIds.join(',')}`);
      }

      return { applied, saversSwitchedOffSiteIds };
    });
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
        newValue: { module: entry.module, enabled: entry.after, reason: entry.reason },
        summary: entry.reason ? `${entry.summary} (${entry.reason})` : entry.summary,
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      },
    });
  }
}

import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditArea, FeeCalc, FeeType, ModuleKey, ModulePriceKey, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { parseTiers } from '../../marketplace-core/fees/compute-fee';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import {
  DEFAULT_MODULE_PRICES,
  firstDayOfNextMonth,
  zonedMidnight,
} from '../../marketplace-core/modules/fee-preview';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { forbiddenSite, invalidPrice, reasonRequired } from '../savers.errors';
import { SaversClock } from '../savers-clock';
import { CreatePricesDto } from './modules-admin.dto';
import { FALLBACK_TIMEZONE, ModulesViewService } from './modules-view.service';

export const PRICE_AUDIT_ACTION = 'module_prices.scheduled';

interface PriceRow {
  priceKey: ModulePriceKey;
  siteId: number | null;
  amountMinor: number;
  currency: string;
  effectiveFrom: Date;
  reason: string;
}

/**
 * D06 commercial terms per organisation (PB3, CONTRACT §E): module prices, the Savers commission override and the
 * Sell More agreement. Append-only: a change is new rows from the 1st of a future month; nothing is updated.
 */
@Injectable()
export class ModulePricesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly markets: MarketSettingsService,
    private readonly view: ModulesViewService,
    private readonly clock: SaversClock,
  ) {}

  /** What applies now, and everything scheduled after now. */
  async list(organisationId: number) {
    const org = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { id: true, organizationType: true },
    });
    if (!org) throw new NotFoundException('Organisation not found');

    const now = this.clock.now();
    const [scope, tz, prices, overrides, agreements] = await Promise.all([
      this.view.scopeFor(org.id, org.organizationType),
      this.markets.orgTimezone(org.id),
      this.prisma.modulePrice.findMany({ where: { organisationId: org.id }, orderBy: { id: 'asc' } }),
      this.prisma.orgFeeOverride.findMany({
        where: { organisationId: org.id, module: ModuleKey.SAVERS, feeType: FeeType.COMMISSION },
        orderBy: { id: 'asc' },
      }),
      this.prisma.sellMoreAgreement.findMany({ where: { organisationId: org.id }, orderBy: { id: 'asc' } }),
    ]);

    const isFuture = (d: Date) => d.getTime() > now.getTime();
    /** Latest row with effectiveFrom ≤ now; ties → the later row. */
    const current = <T extends { effectiveFrom: Date }>(rows: T[]): T | null =>
      rows.reduce<T | null>(
        (best, r) =>
          !isFuture(r.effectiveFrom) && (!best || r.effectiveFrom.getTime() >= best.effectiveFrom.getTime()) ? r : best,
        null,
      );

    const groups = new Map<string, PriceRow[]>();
    for (const p of prices) {
      const k = `${p.priceKey}:${p.siteId ?? ''}`;
      groups.set(k, [...(groups.get(k) ?? []), p]);
    }
    const currentItems = [...groups.values()]
      .map((rows) => current(rows))
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .map(priceView);

    const override = current(overrides);
    const agreement = current(agreements);
    return {
      scope,
      /** SG1 (D06 "market rate 20%"): this organisation's rate now, and the market's */
      saversCommission: await this.view.saversCommission(org.id, now),
      timezone: tz ?? FALLBACK_TIMEZONE,
      defaults: DEFAULT_MODULE_PRICES[scope],
      current: {
        items: currentItems,
        saversCommissionBps: override ? overrideView(override) : null,
        sellMoreAgreement: agreement ? agreementView(agreement) : null,
      },
      scheduled: {
        items: prices.filter((p) => isFuture(p.effectiveFrom)).map(priceView),
        saversCommissionBps: overrides.filter((o) => isFuture(o.effectiveFrom)).map(overrideView),
        sellMoreAgreements: agreements.filter((a) => isFuture(a.effectiveFrom)).map(agreementView),
      },
    };
  }

  async create(organisationId: number, dto: CreatePricesDto, actor: ModuleSwitchActor) {
    const reason = dto.reason?.trim();
    if (!reason) throw reasonRequired();

    const items = dto.items ?? [];
    if (!items.length && dto.saversCommissionBpsOverride === undefined && !dto.sellMoreAgreement) {
      throw invalidPrice('Nothing to change: send items, saversCommissionBpsOverride or sellMoreAgreement.');
    }

    const tiers = dto.sellMoreAgreement?.tiers?.length ? this.tiers(dto.sellMoreAgreement.tiers) : null;

    const org = await this.prisma.organisation.findUnique({ where: { id: organisationId }, select: { id: true } });
    if (!org) throw new NotFoundException('Organisation not found');

    const timezone = (await this.markets.orgTimezone(org.id)) ?? FALLBACK_TIMEZONE;
    const effectiveFrom = this.parseEffectiveFrom(dto.effectiveFrom, timezone);

    const seen = new Set<string>();
    for (const item of items) {
      if (item.priceKey === ModulePriceKey.SELL_MORE && item.siteId !== undefined) {
        throw invalidPrice('Sell More is priced for the whole organisation, not per site.', { priceKey: item.priceKey });
      }
      const key = `${item.priceKey}:${item.siteId ?? ''}`;
      if (seen.has(key)) {
        throw invalidPrice('The same price is listed twice.', { priceKey: item.priceKey, siteId: item.siteId ?? null });
      }
      seen.add(key);
    }
    const siteIds = [...new Set(items.map((i) => i.siteId).filter((id): id is number => id !== undefined))];
    if (siteIds.length) {
      const own = await this.prisma.site.findMany({
        where: { id: { in: siteIds }, organisationId: org.id },
        select: { id: true },
      });
      const ownIds = new Set(own.map((s) => s.id));
      const foreign = siteIds.find((id) => !ownIds.has(id));
      if (foreign !== undefined) throw forbiddenSite({ siteId: foreign });
    }

    await this.prisma.$transaction(async (tx) => {
      // Before values: what each key would have been at effectiveFrom without this change.
      const before = await this.valuesAt(tx, org.id, effectiveFrom, items);

      if (items.length) {
        await tx.modulePrice.createMany({
          data: items.map((i) => ({
            organisationId: org.id,
            siteId: i.siteId ?? null,
            priceKey: i.priceKey,
            amountMinor: i.amountMinor,
            effectiveFrom,
            reason,
            createdByUserId: actor.userId,
          })),
        });
      }
      if (dto.saversCommissionBpsOverride !== undefined) {
        await tx.orgFeeOverride.create({
          data: {
            organisationId: org.id,
            module: ModuleKey.SAVERS,
            feeType: FeeType.COMMISSION,
            calc: FeeCalc.FLAT_BPS,
            rateBps: dto.saversCommissionBpsOverride,
            effectiveFrom,
            reason,
            createdByUserId: actor.userId,
          },
        });
      }
      if (dto.sellMoreAgreement) {
        const { tiers: _tiers, ...agreement } = dto.sellMoreAgreement;
        await tx.sellMoreAgreement.create({
          data: { organisationId: org.id, ...agreement, effectiveFrom, reason, createdByUserId: actor.userId },
        });
        // SM1: Sell More charges from OrgFeeOverride only; the agreement row is the record of what was agreed.
        const row = { organisationId: org.id, module: ModuleKey.SELL_MORE, effectiveFrom, reason, createdByUserId: actor.userId };
        await tx.orgFeeOverride.createMany({
          data: [
            tiers
              ? { ...row, feeType: FeeType.COMMISSION, calc: FeeCalc.TIERED_MARGINAL, tiers: tiers as unknown as Prisma.InputJsonValue }
              : { ...row, feeType: FeeType.COMMISSION, calc: FeeCalc.FLAT_BPS, rateBps: agreement.commissionBps },
            { ...row, feeType: FeeType.MONTHLY, calc: FeeCalc.FIXED, amountMinor: agreement.monthlyFeeMinor },
            { ...row, feeType: FeeType.ONBOARDING, calc: FeeCalc.FIXED, amountMinor: agreement.onboardingFeeMinor },
          ],
        });
      }

      const date = dto.effectiveFrom;
      await tx.auditLog.create({
        data: {
          organisationId: org.id,
          actorUserId: actor.userId,
          actorName: actor.name,
          actorEmail: actor.email,
          area: AuditArea.COMMERCIAL_SETTINGS,
          action: PRICE_AUDIT_ACTION,
          entityType: 'Organisation',
          entityId: org.id,
          entityLabel: null,
          previousValue: before as Prisma.InputJsonValue,
          newValue: {
            effectiveFrom: date,
            items: items.map((i) => ({ priceKey: i.priceKey, siteId: i.siteId ?? null, amountMinor: i.amountMinor })),
            ...(dto.saversCommissionBpsOverride !== undefined
              ? { saversCommissionBps: dto.saversCommissionBpsOverride }
              : {}),
            ...(dto.sellMoreAgreement ? { sellMoreAgreement: JSON.parse(JSON.stringify(dto.sellMoreAgreement)) as Prisma.InputJsonObject } : {}),
            reason,
          },
          summary: `Prices from ${date} set (${reason})`,
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
        },
      });
    });

    return this.list(org.id);
  }

  private tiers(value: unknown) {
    try {
      return parseTiers(value);
    } catch (err) {
      throw invalidPrice(`Check the Sell More commission: ${(err as Error).message}.`);
    }
  }

  /** `YYYY-MM-DD`, day 01, no earlier than the 1st of next month in the org timezone → local midnight (UTC). */
  private parseEffectiveFrom(value: string, timezone: string): Date {
    const [y, m, d] = value.split('-').map(Number);
    const valid = m >= 1 && m <= 12 && d === 1;
    const earliest = firstDayOfNextMonth(this.clock.now(), timezone).date;
    if (!valid || value < earliest) {
      throw invalidPrice(`effectiveFrom must be the first day of a future month (${earliest} or later).`, {
        effectiveFrom: value,
        earliest,
      });
    }
    return zonedMidnight(y, m, 1, timezone);
  }

  private async valuesAt(
    tx: Prisma.TransactionClient,
    organisationId: number,
    at: Date,
    items: { priceKey: ModulePriceKey; siteId?: number }[],
  ) {
    const rows = await tx.modulePrice.findMany({
      where: { organisationId, effectiveFrom: { lte: at } },
      orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }],
      select: { priceKey: true, siteId: true, amountMinor: true },
    });
    return {
      items: items.map((i) => ({
        priceKey: i.priceKey,
        siteId: i.siteId ?? null,
        amountMinor:
          rows.filter((r) => r.priceKey === i.priceKey && r.siteId === (i.siteId ?? null)).at(-1)?.amountMinor ?? null,
      })),
    };
  }
}

function priceView(p: PriceRow) {
  return {
    priceKey: p.priceKey,
    siteId: p.siteId,
    amountMinor: p.amountMinor,
    currency: p.currency,
    effectiveFrom: p.effectiveFrom.toISOString(),
    reason: p.reason,
  };
}

function overrideView(o: { rateBps: number | null; effectiveFrom: Date; reason: string }) {
  return { rateBps: o.rateBps, effectiveFrom: o.effectiveFrom.toISOString(), reason: o.reason };
}

function agreementView(a: {
  monthlyFeeMinor: number;
  creditAgainstCommission: boolean;
  commissionBps: number;
  onboardingFeeMinor: number;
  effectiveFrom: Date;
  reason: string;
}) {
  return {
    monthlyFeeMinor: a.monthlyFeeMinor,
    creditAgainstCommission: a.creditAgainstCommission,
    commissionBps: a.commissionBps,
    onboardingFeeMinor: a.onboardingFeeMinor,
    effectiveFrom: a.effectiveFrom.toISOString(),
    reason: a.reason,
  };
}

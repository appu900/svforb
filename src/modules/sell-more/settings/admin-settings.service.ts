import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditArea, FeeBasis, FeeCalc, FeeSchedule, FeeType, MarketStatus, ModuleKey, Prisma, SellMoreMarketSetting } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { instantForLocalTime, localDateAt } from '../../connections/connection.schedule';
import { FeeRule, pickEffective } from '../../marketplace-core/fees/compute-fee';
import { toFeeRule } from '../../marketplace-core/fees/fee-rule.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { AdminMarketsService } from '../../savers/admin/admin-markets.service';
import { adminAudit, platformAuditLog } from '../../savers/admin/admin-write';
import { SaversClock } from '../../savers/savers-clock';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreAddMarketDto, SellMoreCommissionDto, SellMoreOrgTermsDto, SellMoreSettingsWriteDto } from './admin-settings.dto';
import { commissionOn, commissionRule, commissionTerms } from './fee-terms';
import { SellMoreSettingsService } from './sell-more-settings.service';

/** Settings a version holds, in API order. */
const KEYS = [
  'freeMonths',
  'minimumOrderMinor',
  'savingLimitPercent',
  'answerHours',
  'maxRounds',
  'confirmBusinessDays',
  'holidays',
  'openRequestLimit',
  'notHumanEnabled',
  'notHumanStates',
  'notHumanBusinessTypes',
  'termsVersion',
  'termsUrl',
] as const;
type Key = (typeof KEYS)[number];

/** Used for the first version of a market, for anything the admin leaves out. */
const FIRST_VERSION: Omit<Record<Key, unknown>, 'minimumOrderMinor' | 'termsVersion'> = {
  freeMonths: 0,
  savingLimitPercent: 70,
  answerHours: 24,
  maxRounds: 3,
  confirmBusinessDays: 5,
  holidays: [],
  openRequestLimit: 20,
  notHumanEnabled: false,
  notHumanStates: [],
  notHumanBusinessTypes: [],
  termsUrl: null,
};

const FEES: { feeType: FeeType; basis: FeeBasis }[] = [
  { feeType: FeeType.COMMISSION, basis: FeeBasis.GROSS_EX_TAX },
  { feeType: FeeType.MONTHLY, basis: FeeBasis.PER_MONTH },
  { feeType: FeeType.ONBOARDING, basis: FeeBasis.ONE_OFF },
];

/** The PDF's worked example (D09): one $8,000 order. */
const EXAMPLE_MINOR = 800_000;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const ruleData = (r: FeeRule) => ({
  calc: r.calc,
  rateBps: r.rateBps ?? null,
  amountMinor: r.amountMinor ?? null,
  ...(r.tiers ? { tiers: r.tiers as unknown as Prisma.InputJsonValue } : {}),
});

/** The first values came with the installation, with a note for developers instead of a person's reason. */
const shownReason = (reason: string): string => (reason.startsWith('seed:') ? 'Launch values' : reason);

/**
 * D09 fees and settings. Every change is a new dated row, from tomorrow (market time) at the earliest, with a reason;
 * nothing is updated, so existing orders keep their terms (R-SM-FEE-13).
 */
@Injectable()
export class SellMoreAdminSettingsService {
  private readonly logger = new Logger(SellMoreAdminSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SellMoreSettingsService,
    private readonly adminMarkets: AdminMarketsService,
    private readonly clock: SaversClock,
  ) {}

  async list() {
    const now = this.clock.now();
    const markets = await this.load();
    return { rows: markets.map((m) => this.view(m, now)) };
  }

  async get(code: string) {
    return this.view(await this.one(code), this.clock.now());
  }

  async write(code: string, dto: SellMoreSettingsWriteDto, reason: string, actor: ModuleSwitchActor) {
    const m = await this.one(code);
    const effectiveFrom = this.date(dto.effectiveFrom, m.timezoneDefault);
    const base = pickEffective(m.sellMoreSettings, effectiveFrom);

    const next: Record<string, unknown> = {};
    for (const k of KEYS) {
      const sent = (dto as unknown as Record<string, unknown>)[k];
      next[k] = sent !== undefined ? sent : base ? base[k] : (FIRST_VERSION as Record<string, unknown>)[k];
    }
    if (next.minimumOrderMinor === undefined || next.termsVersion === undefined) {
      throw new BadRequestException('This market has no Sell More settings yet; also send minimumOrderMinor and termsVersion.');
    }
    if (next.notHumanEnabled === true && !(next.notHumanStates as string[]).length) {
      throw new BadRequestException('Choose the states where food not for human consumption may be sold.');
    }
    next.holidays = [...new Set(next.holidays as string[])].sort();

    const fees = this.feeChanges(m.feeSchedules, dto, effectiveFrom);
    const changed = KEYS.filter((k) => !base || !same(next[k], base[k]));
    if (base && !changed.length && !fees.length) throw new BadRequestException('Nothing to change.');

    await this.prisma.$transaction(async (tx) => {
      const clash = await tx.sellMoreMarketSetting.findUnique({ where: { marketId_effectiveFrom: { marketId: m.id, effectiveFrom } }, select: { id: true } });
      if (clash) throw new BadRequestException('A change is already planned from that date. Pick another date.');
      await tx.sellMoreMarketSetting.create({
        data: { marketId: m.id, effectiveFrom, reason, changedByUserId: actor.userId, ...(next as unknown as Pick<SellMoreMarketSetting, Key>) },
      });
      for (const f of fees) {
        await tx.feeSchedule.create({
          data: { module: ModuleKey.SELL_MORE, marketId: m.id, feeType: f.feeType, basis: f.basis, ...ruleData(f.rule), effectiveFrom, reason, createdByUserId: actor.userId },
        });
      }
    });
    platformAuditLog(this.logger, actor, 'sell_more.settings_versioned', `Market ${code}`, reason, {
      effectiveFrom: effectiveFrom.toISOString(),
      changed: Object.fromEntries(changed.map((k) => [k, { from: base?.[k] ?? null, to: next[k] }])),
      fees: fees.map((f) => ({ feeType: f.feeType, from: f.before, to: f.rule })),
    });
    return this.get(code);
  }

  /** Newest first: who, when, why, and each value before and after. */
  async history(code: string) {
    const m = await this.one(code);
    const versions = [...m.sellMoreSettings].sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
    const names = await this.names(versions.map((v) => v.changedByUserId));
    const rows = versions.map((v, i) => {
      const prev = i > 0 ? versions[i - 1] : null;
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of KEYS) if (!prev || !same(prev[k], v[k])) changes[k] = { from: prev ? prev[k] : null, to: v[k] };
      for (const { feeType } of FEES) {
        const at = this.fee(m.feeSchedules, feeType, v.effectiveFrom);
        const before = prev ? this.fee(m.feeSchedules, feeType, prev.effectiveFrom) : null;
        const show = (r: FeeRule | null) => (r === null ? null : feeType === FeeType.COMMISSION ? commissionTerms(r) : (r.amountMinor ?? 0));
        if (!same(show(at), show(before))) {
          changes[feeType === FeeType.COMMISSION ? 'commission' : feeType === FeeType.MONTHLY ? 'monthlyFeeMinor' : 'onboardingFeeMinor'] = { from: show(before), to: show(at) };
        }
      }
      return {
        effectiveFrom: v.effectiveFrom.toISOString(),
        changedAt: v.createdAt.toISOString(),
        changedBy: v.changedByUserId === null ? null : { userId: v.changedByUserId, name: names.get(v.changedByUserId) ?? `User ${v.changedByUserId}` },
        reason: shownReason(v.reason),
        changes,
      };
    });
    return { code: m.code, rows: rows.reverse() };
  }

  /** Adds a market in DRAFT. It can trade only once it has settings, fees and is made LIVE (D05). */
  async addMarket(dto: SellMoreAddMarketDto, reason: string, actor: ModuleSwitchActor) {
    const existing = await this.prisma.market.findUnique({ where: { code: dto.code }, include: { sellMoreSettings: { take: 1 } } });
    if (existing?.sellMoreSettings.length) throw new BadRequestException('This market already has Sell More settings.');
    if (!existing) {
      const { name, currency, taxName, taxRateBps, timezone } = dto;
      if (!name || !currency || !taxName || taxRateBps === undefined || !timezone) {
        throw new BadRequestException('A new market needs a name, currency, tax name, tax rate and time zone.');
      }
      await this.adminMarkets.create({ code: dto.code, name, currency, taxName, taxRateBps, timezone });
    }
    platformAuditLog(this.logger, actor, 'sell_more.market_added', `Market ${dto.code}`, reason, { created: !existing });
    return this.get(dto.code);
  }

  /** D09 "Special deals": organisations with their own terms, now or planned. */
  async overrides() {
    const now = this.clock.now();
    const [fees, terms] = await Promise.all([
      this.prisma.orgFeeOverride.findMany({ where: { module: ModuleKey.SELL_MORE }, orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }] }),
      this.prisma.sellMoreOrgTerm.findMany({ orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }] }),
    ]);
    const orgIds = [...new Set([...fees, ...terms].map((r) => r.organisationId))];
    const orgs = await this.prisma.organisation.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const view = async (org: { id: number; name: string }) => {
      const dates = [...fees, ...terms].filter((r) => r.organisationId === org.id).map((r) => r.effectiveFrom.getTime());
      const nextChange = dates.filter((d) => d > now.getTime()).sort((a, b) => a - b)[0];
      const resolved = await this.settings.terms(org.id, await this.settings.marketCodeFor(org.id), now);
      const latest = [...fees, ...terms].filter((r) => r.organisationId === org.id).at(-1);
      return {
        organisationId: org.id,
        name: org.name,
        terms: resolved?.terms ?? null,
        since: dates.filter((d) => d <= now.getTime()).length ? new Date(Math.max(...dates.filter((d) => d <= now.getTime()))).toISOString() : null,
        nextChangeAt: nextChange === undefined ? null : new Date(nextChange).toISOString(),
        reason: latest ? shownReason(latest.reason) : null,
      };
    };
    const rows: Awaited<ReturnType<typeof view>>[] = [];
    for (const org of orgs) rows.push(await view(org));
    return { rows };
  }

  async setOrgTerms(organisationId: number, dto: SellMoreOrgTermsDto, reason: string, actor: ModuleSwitchActor) {
    const org = await this.prisma.organisation.findUnique({ where: { id: organisationId }, select: { id: true, name: true } });
    if (!org) throw new NotFoundException('Organisation not found');
    const marketCode = await this.settings.marketCodeFor(organisationId);
    const market = await this.settings.market(marketCode, this.clock.now());
    const effectiveFrom = this.date(dto.effectiveFrom, market.timezone);

    const rules: { feeType: FeeType; rule: FeeRule }[] = [];
    if (dto.commission) rules.push({ feeType: FeeType.COMMISSION, rule: this.commission(dto.commission) });
    if (dto.monthlyFeeMinor !== undefined) rules.push({ feeType: FeeType.MONTHLY, rule: { calc: FeeCalc.FIXED, amountMinor: dto.monthlyFeeMinor } });
    if (dto.onboardingFeeMinor !== undefined) rules.push({ feeType: FeeType.ONBOARDING, rule: { calc: FeeCalc.FIXED, amountMinor: dto.onboardingFeeMinor } });
    if (!rules.length && dto.invoicedMonthly === undefined) throw new BadRequestException('Nothing to change.');

    const before = await this.settings.terms(organisationId, market.code, effectiveFrom);
    await this.prisma.$transaction(async (tx) => {
      for (const r of rules) {
        await tx.orgFeeOverride.create({
          data: { organisationId, module: ModuleKey.SELL_MORE, feeType: r.feeType, ...ruleData(r.rule), effectiveFrom, reason, createdByUserId: actor.userId },
        });
      }
      if (dto.invoicedMonthly !== undefined) {
        await tx.sellMoreOrgTerm.create({ data: { organisationId, invoicedMonthly: dto.invoicedMonthly, effectiveFrom, reason, createdByUserId: actor.userId } });
      }
      await adminAudit(tx, actor, {
        organisationId,
        area: AuditArea.SELL_MORE,
        action: 'sell_more.terms_set',
        entityType: 'Organisation',
        entityId: organisationId,
        entityLabel: org.name,
        before: before?.terms ?? null,
        after: { effectiveFrom: dto.effectiveFrom, commission: dto.commission, monthlyFeeMinor: dto.monthlyFeeMinor, onboardingFeeMinor: dto.onboardingFeeMinor, invoicedMonthly: dto.invoicedMonthly },
        reason,
        summary: `Sell More terms from ${dto.effectiveFrom} set (${reason})`,
      });
    });
    const after = await this.settings.terms(organisationId, market.code, effectiveFrom);
    return { organisationId, name: org.name, effectiveFrom: effectiveFrom.toISOString(), terms: after?.terms ?? null };
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private load(code?: string) {
    return this.prisma.market.findMany({
      where: code ? { code } : {},
      include: {
        sellMoreSettings: { orderBy: { effectiveFrom: 'asc' } },
        feeSchedules: { where: { module: ModuleKey.SELL_MORE }, orderBy: { id: 'asc' } },
      },
      orderBy: { code: 'asc' },
    });
  }

  private async one(code: string) {
    const [m] = /^[A-Z]{2}$/.test(code) ? await this.load(code) : [];
    if (!m) throw new NotFoundException('Market not found');
    return m;
  }

  private view(m: Awaited<ReturnType<SellMoreAdminSettingsService['load']>>[number], now: Date) {
    const at = (when: Date) => {
      const s = pickEffective(m.sellMoreSettings, when);
      if (!s) return null;
      const commission = this.fee(m.feeSchedules, FeeType.COMMISSION, when);
      const amount = (t: FeeType) => this.fee(m.feeSchedules, t, when)?.amountMinor ?? null;
      const { id: _id, marketId: _m, changedByUserId: _u, effectiveFrom, createdAt: _c, ...values } = s;
      return {
        effectiveFrom: effectiveFrom.toISOString(),
        ...values,
        commission: commission ? commissionTerms(commission) : null,
        monthlyFeeMinor: amount(FeeType.MONTHLY),
        onboardingFeeMinor: amount(FeeType.ONBOARDING),
        exampleOrder: commission ? { goodsMinor: EXAMPLE_MINOR, commissionMinor: commissionOn(commission, EXAMPLE_MINOR) } : null,
      };
    };
    const future = m.sellMoreSettings.filter((s) => s.effectiveFrom > now);
    const active = this.fee(m.feeSchedules, FeeType.COMMISSION, now, false) !== null && this.fee(m.feeSchedules, FeeType.MONTHLY, now, false) !== null;
    return {
      code: m.code,
      name: m.name,
      currency: m.currency,
      taxName: m.taxName,
      taxRateBps: m.taxRateBps,
      timezone: m.timezoneDefault,
      status: m.sellMoreSettings.length ? m.status : MarketStatus.NOT_SET_UP,
      /** false until the launch rate is switched on: nobody can publish yet */
      feesActive: active,
      current: at(now),
      scheduled: future.map((s) => at(s.effectiveFrom)),
    };
  }

  /** `orInactive`: before launch show the seeded rate that has no date yet. */
  private fee(rows: readonly FeeSchedule[], feeType: FeeType, at: Date, orInactive = true): FeeRule | null {
    const own = rows.filter((r) => r.feeType === feeType);
    const row = pickEffective([...own].reverse(), at) ?? (orInactive ? own.find((r) => r.effectiveFrom === null) : undefined);
    return row ? toFeeRule(row) : null;
  }

  /** Fees sent, plus any that are still inactive once a first dated change is made, so a market is never half priced. */
  private feeChanges(rows: readonly FeeSchedule[], dto: SellMoreSettingsWriteDto, at: Date) {
    const sent: Partial<Record<FeeType, FeeRule>> = {
      ...(dto.commission ? { COMMISSION: this.commission(dto.commission) } : {}),
      ...(dto.monthlyFeeMinor !== undefined ? { MONTHLY: { calc: FeeCalc.FIXED, amountMinor: dto.monthlyFeeMinor } } : {}),
      ...(dto.onboardingFeeMinor !== undefined ? { ONBOARDING: { calc: FeeCalc.FIXED, amountMinor: dto.onboardingFeeMinor } } : {}),
    };
    const anySent = Object.keys(sent).length > 0;
    return FEES.flatMap(({ feeType, basis }) => {
      const active = this.fee(rows, feeType, at, false);
      const before = active ?? this.fee(rows, feeType, at);
      const rule = sent[feeType] ?? (anySent && !active ? before : undefined);
      if (!rule || (active && same(ruleData(active), ruleData(rule)))) return [];
      return [{ feeType, basis, rule, before: active }];
    });
  }

  private commission(dto: SellMoreCommissionDto): FeeRule {
    try {
      const rule = commissionRule(dto);
      commissionOn(rule, EXAMPLE_MINOR);
      return rule;
    } catch (err) {
      throw sellMoreError('INVALID_PRICE', `Check the commission: ${(err as Error).message}.`);
    }
  }

  /** Local midnight of `value` in `tz`; tomorrow at the earliest. */
  private date(value: string, tz: string): Date {
    const local = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(local.getTime()) || local.toISOString().slice(0, 10) !== value) throw sellMoreError('INVALID_DATES', 'effectiveFrom is not a date.');
    const today = localDateAt(tz, this.clock.now());
    if (local.getTime() <= today.getTime()) {
      throw sellMoreError('INVALID_DATES', `Changes can start tomorrow at the earliest (today in ${tz} is ${today.toISOString().slice(0, 10)}).`);
    }
    return instantForLocalTime(tz, local, 0);
  }

  private async names(ids: (number | null)[]): Promise<Map<number, string>> {
    const wanted = [...new Set(ids.filter((x): x is number => x !== null))];
    if (!wanted.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, firstName: true, lastName: true } });
    return new Map(users.map((u) => [u.id, `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || `User ${u.id}`]));
  }
}

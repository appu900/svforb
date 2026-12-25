import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { MarketSettingVersion, MarketStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { instantForLocalTime, localDateAt } from '../../connections/connection.schedule';
import { pickEffective } from '../../marketplace-core/fees/compute-fee';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { estimateBusinessShare } from '../../marketplace-core/money/allocation';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { SaversClock } from '../savers-clock';
import { platformAuditLog } from './admin-write';
import { SaversAddMarketDto, SaversMarketSettingsWriteDto } from './admin.dto';

/** The settings a version holds (SPEC §3), in API order. */
export const SETTING_KEYS = [
  'commissionBps',
  'donationEnabled',
  'donationShareBps',
  'donationRecipientName',
  'estimatedFeeBps',
  'estimatedFeeFixedMinor',
  'cancellationCutoffMinutes',
  'noShowGraceMinutes',
  'reservationTtlSeconds',
  'issueReportWindowHours',
  'purchaseLimitsEnabled',
  'defaultMaxPerCustomer',
  'minBagDiscountBps',
  'minItemDiscountBps',
  'minOrderTotalMinor',
  'noShowFlagThreshold',
  'issueFlagThreshold',
  'flagWindowDays',
  'allergenLabels',
  'dateRules',
] as const;
type SettingKey = (typeof SETTING_KEYS)[number];
type Settings = Pick<MarketSettingVersion, SettingKey>;

/** Settings that may be null; every other one must be set on the first version of a market. */
const NULLABLE: ReadonlySet<SettingKey> = new Set(['donationRecipientName', 'defaultMaxPerCustomer', 'minBagDiscountBps', 'minItemDiscountBps', 'minOrderTotalMinor']);

const BPS = 10_000;
const roundHalfUp = (num: number, den: number) => Math.floor((num * 2 + den) / (den * 2));

export interface MarketPreview {
  grossMinor: number;
  estimatedFeeMinor: number;
  businessMinor: number;
  savefulMinor: number;
  donationMinor: number;
}

/** D05 "$10 order" preview with the example fee (the same estimate businesses see when listing, SPEC §5.3). */
export function preview(s: Pick<Settings, 'commissionBps' | 'donationEnabled' | 'donationShareBps' | 'estimatedFeeBps' | 'estimatedFeeFixedMinor'>, grossMinor = 1000): MarketPreview {
  const fee = Math.min(grossMinor, roundHalfUp(grossMinor * s.estimatedFeeBps + s.estimatedFeeFixedMinor * BPS, BPS));
  const business = estimateBusinessShare(grossMinor, s, s.commissionBps);
  const saveful = Math.max(0, grossMinor - fee - business);
  const donation = s.donationEnabled ? roundHalfUp(saveful * s.donationShareBps, BPS) : 0;
  return { grossMinor, estimatedFeeMinor: fee, businessMinor: business, savefulMinor: saveful, donationMinor: donation };
}

function settingsOf(v: MarketSettingVersion): Settings & { versionId: number; effectiveFrom: string; reason: string; createdAt: string } {
  const out: Record<string, unknown> = { versionId: v.id, effectiveFrom: v.effectiveFrom.toISOString() };
  for (const k of SETTING_KEYS) out[k] = v[k];
  out.reason = v.reason;
  out.createdAt = v.createdAt.toISOString();
  return out as Settings & { versionId: number; effectiveFrom: string; reason: string; createdAt: string };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * D05 market settings (PB2b, CONTRACT §E, SPEC §3). A change is always a new MarketSettingVersion (append-only, never an
 * update) effective from a local date ≥ tomorrow in the market's timezone, so orders already paid keep the rates they
 * were charged at (orders snapshot them at checkout) and a change can be scheduled. The version row is the audit
 * record (who = changedByUserId, why = reason); `audit_logs` needs an organisation, so a structured log line is the
 * second record.
 */
@Injectable()
export class AdminMarketsService {
  private readonly logger = new Logger(AdminMarketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly markets: MarketSettingsService,
    private readonly clock: SaversClock,
  ) {}

  async list() {
    const now = this.clock.now();
    const markets = await this.prisma.market.findMany({ include: { settings: { orderBy: { effectiveFrom: 'asc' } } }, orderBy: { code: 'asc' } });
    return {
      rows: markets.map((m) => {
        const current = pickEffective(m.settings, now);
        return {
          code: m.code,
          name: m.name,
          currency: m.currency,
          timezone: m.timezoneDefault,
          status: m.status,
          currentVersionId: current?.id ?? null,
          currentEffectiveFrom: current?.effectiveFrom.toISOString() ?? null,
          scheduledChanges: m.settings.filter((s) => s.effectiveFrom > now).length,
        };
      }),
    };
  }

  /**
   * SG1 (D05 "Add market"): a market in DRAFT. Nobody can sell there until its settings are planned (`write`, which needs
   * every setting the first time) and its status is LIVE.
   */
  async add(dto: SaversAddMarketDto, reason: string, actor: ModuleSwitchActor) {
    await this.create(dto);
    platformAuditLog(this.logger, actor, 'market.added', `Market ${dto.code}`, reason, { currency: dto.currency, taxRateBps: dto.taxRateBps });
    return this.get(dto.code);
  }

  /** Also used by Sell More, so a market is made in one place. */
  async create(m: Omit<SaversAddMarketDto, 'reason'>): Promise<void> {
    try {
      new Intl.DateTimeFormat('en-AU', { timeZone: m.timezone });
    } catch {
      throw new BadRequestException('timezone is not a known time zone.');
    }
    const { count } = await this.prisma.market.createMany({
      data: [{ code: m.code, name: m.name, currency: m.currency, taxName: m.taxName, taxRateBps: m.taxRateBps, timezoneDefault: m.timezone, status: MarketStatus.DRAFT }],
      skipDuplicates: true,
    });
    if (!count) throw new BadRequestException('This market already exists.');
    await this.markets.invalidateMarket(m.code);
  }

  async get(code: string) {
    const m = await this.market(code);
    const now = this.clock.now();
    const current = pickEffective(m.settings, now);
    return {
      code: m.code,
      name: m.name,
      currency: m.currency,
      taxName: m.taxName,
      taxRateBps: m.taxRateBps,
      timezone: m.timezoneDefault,
      status: m.status,
      current: current ? settingsOf(current) : null,
      scheduled: m.settings.filter((s) => s.effectiveFrom > now).map(settingsOf),
      preview: current ? preview(current) : null,
    };
  }

  async write(code: string, dto: SaversMarketSettingsWriteDto, reason: string, actor: ModuleSwitchActor) {
    const m = await this.market(code);
    const tz = m.timezoneDefault;
    const now = this.clock.now();
    const local = new Date(`${dto.effectiveFrom}T00:00:00Z`);
    if (Number.isNaN(local.getTime()) || local.toISOString().slice(0, 10) !== dto.effectiveFrom) throw new BadRequestException('effectiveFrom is not a date.');
    const today = localDateAt(tz, now);
    if (local.getTime() <= today.getTime()) {
      throw new BadRequestException(`effectiveFrom must be tomorrow or later in ${tz} (today there is ${today.toISOString().slice(0, 10)}).`);
    }
    const effectiveFrom = instantForLocalTime(tz, local, 0);

    // What is not in the body keeps the value in effect at effectiveFrom.
    const base = pickEffective(m.settings, effectiveFrom);
    const next: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const k of SETTING_KEYS) {
      const v = (dto as unknown as Record<string, unknown>)[k];
      if (v !== undefined) next[k] = v;
      else if (base) next[k] = base[k];
      else if (NULLABLE.has(k)) next[k] = null;
      else missing.push(k);
    }
    if (missing.length) throw new BadRequestException(`This market has no settings yet; also send: ${missing.join(', ')}.`);
    if (next.donationEnabled === true && (typeof next.donationRecipientName !== 'string' || next.donationRecipientName.trim() === '')) {
      throw new BadRequestException('donationRecipientName is required when donations are on.');
    }
    if (typeof next.donationRecipientName === 'string' && next.donationRecipientName.trim() === '') next.donationRecipientName = null;
    const statusChange = dto.status !== undefined && dto.status !== m.status;
    if (base && SETTING_KEYS.every((k) => same(next[k], base[k])) && !statusChange) throw new BadRequestException('Nothing to change.');

    const created = await this.prisma.$transaction(async (tx) => {
      // Two versions from the same instant would make "the one in effect" ambiguous: refuse the second.
      const clash = await tx.marketSettingVersion.findFirst({ where: { marketId: m.id, effectiveFrom }, select: { id: true } });
      if (clash) throw new BadRequestException('A change is already scheduled from that date; pick another date.');
      const row = await tx.marketSettingVersion.create({
        data: {
          marketId: m.id,
          effectiveFrom,
          reason,
          changedByUserId: actor.userId,
          ...(next as unknown as Omit<Prisma.MarketSettingVersionUncheckedCreateInput, 'marketId' | 'effectiveFrom' | 'reason'>),
          allergenLabels: next.allergenLabels as Prisma.InputJsonValue,
          dateRules: next.dateRules as Prisma.InputJsonValue,
        },
      });
      if (statusChange) await tx.market.update({ where: { id: m.id }, data: { status: dto.status } });
      return row;
    });
    await this.markets.invalidateMarket(code);
    platformAuditLog(this.logger, actor, 'market.settings_versioned', `Market ${code} version ${created.id}`, reason, {
      effectiveFrom: created.effectiveFrom.toISOString(),
      changed: SETTING_KEYS.filter((k) => !base || !same(next[k], base[k])),
      ...(statusChange ? { status: { from: m.status, to: dto.status } } : {}),
    });
    return { version: settingsOf(created), status: dto.status ?? m.status, preview: preview(created) };
  }

  /** D05 change history, newest first: each version with who, when, why and what changed against the one before. */
  async history(code: string) {
    const m = await this.market(code);
    const byCreation = [...m.settings].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
    const userIds = [...new Set(byCreation.map((v) => v.changedByUserId).filter((x): x is number => x !== null))];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || `User ${u.id}`]));
    const rows = byCreation.map((v, i) => {
      const prev = i > 0 ? byCreation[i - 1] : null;
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of SETTING_KEYS) if (!prev || !same(prev[k], v[k])) changes[k] = { from: prev ? prev[k] : null, to: v[k] };
      return {
        versionId: v.id,
        effectiveFrom: v.effectiveFrom.toISOString(),
        changedAt: v.createdAt.toISOString(),
        changedBy: v.changedByUserId === null ? null : { userId: v.changedByUserId, name: nameOf.get(v.changedByUserId) ?? `User ${v.changedByUserId}` },
        reason: v.reason,
        changes,
      };
    });
    return { code: m.code, rows: rows.reverse() };
  }

  private async market(code: string) {
    if (!/^[A-Z]{2}$/.test(code)) throw new NotFoundException('Market not found');
    const m = await this.prisma.market.findUnique({ where: { code }, include: { settings: { orderBy: { effectiveFrom: 'asc' } } } });
    if (!m) throw new NotFoundException('Market not found');
    return m;
  }
}

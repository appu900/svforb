import { Injectable } from '@nestjs/common';
import { FeeCalc, FeeType, ModuleKey, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { FeeRule, parseTiers } from './compute-fee';

export interface ResolvedFeeRule extends FeeRule {
  source: 'ORG_OVERRIDE' | 'FEE_SCHEDULE';
  effectiveFrom: Date;
}

type Db = Pick<Prisma.TransactionClient, 'orgFeeOverride' | 'feeSchedule' | 'market'>;

interface FeeRow {
  calc: FeeCalc;
  rateBps: number | null;
  amountMinor: number | null;
  tiers: Prisma.JsonValue;
}

/** A stored row as a checked rule: a broken row throws here, before any money is worked out with it. */
export function toFeeRule(row: FeeRow): FeeRule {
  if (row.calc === FeeCalc.TIERED_MARGINAL) return { calc: row.calc, tiers: parseTiers(row.tiers) };
  if (row.calc === FeeCalc.FIXED) {
    if (row.amountMinor === null) throw new RangeError('FIXED fee needs amountMinor');
    return { calc: row.calc, amountMinor: row.amountMinor };
  }
  if (row.rateBps === null) throw new RangeError('FLAT_BPS fee needs rateBps');
  return { calc: row.calc, rateBps: row.rateBps };
}

/**
 * The whole fee rule (flat, tiered or fixed) for a module and fee type at `at`: the organisation's own deal, else the
 * market's schedule, else null. It never falls back to another module's rate or to market settings (R-SM-FEE-01).
 * Savers keeps using FeeService.resolveCommissionBps.
 */
@Injectable()
export class FeeRuleService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    input: { organisationId: number | null; module: ModuleKey; feeType: FeeType; marketCode: string; at: Date },
    db: Db = this.prisma,
  ): Promise<ResolvedFeeRule | null> {
    const { module, feeType, at } = input;
    if (input.organisationId !== null) {
      const own = await db.orgFeeOverride.findFirst({
        where: { organisationId: input.organisationId, module, feeType, effectiveFrom: { lte: at } },
        // Two rows from the same instant: the later one is the correction.
        orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
      });
      if (own) return { ...toFeeRule(own), source: 'ORG_OVERRIDE', effectiveFrom: own.effectiveFrom };
    }
    const row = await db.feeSchedule.findFirst({
      where: { module, feeType, market: { code: input.marketCode }, effectiveFrom: { not: null, lte: at } },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
    });
    return row?.effectiveFrom ? { ...toFeeRule(row), source: 'FEE_SCHEDULE', effectiveFrom: row.effectiveFrom } : null;
  }

  /** The seeded, not yet active rate of a market. Only to show a price before launch; never to charge with. */
  async inactive(module: ModuleKey, feeType: FeeType, marketCode: string): Promise<FeeRule | null> {
    const row = await this.prisma.feeSchedule.findFirst({
      where: { module, feeType, market: { code: marketCode }, effectiveFrom: null },
      orderBy: { id: 'desc' },
    });
    return row ? toFeeRule(row) : null;
  }
}

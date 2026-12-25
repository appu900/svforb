import { Inject, Injectable } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuditArea, Prisma, SellMoreChargeKind, SellMoreChargeStatus } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';
import { adminAudit } from '../../savers/admin/admin-write';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMorePageDto, likePattern, pageOf, paged } from '../common/paging';
import { SellMoreRequest } from '../common/sell-more-request';
import { SellMoreTx } from '../common/sell-more-tx';
import { sellMoreError } from '../sell-more.errors';
import { SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { SellMoreChargesService, UNPAID } from './charges.service';
import { monthOf, topUp } from './months';

const C = SellMoreChargeStatus;
const K = SellMoreChargeKind;

export class FeesQueryDto {
  @ApiPropertyOptional({ example: '2026-12' }) @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}
export class ChargesQueryDto extends SellMorePageDto {
  @ApiPropertyOptional({ example: '2026-12' }) @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}
export class AdminChargesQueryDto extends SellMorePageDto {
  @ApiPropertyOptional({ enum: SellMoreChargeStatus }) @IsOptional() @IsEnum(SellMoreChargeStatus) status?: SellMoreChargeStatus;
  @ApiPropertyOptional({ description: 'Business name or order reference' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class ChargeReasonDto {
  @ApiProperty() @IsString() @MaxLength(500) reason!: string;
}
export class CreditDto extends ChargeReasonDto {
  @ApiPropertyOptional({ description: 'Without tax; everything that is left when empty' }) @IsOptional() @IsInt() @Min(1) amountMinor?: number;
}

const INCLUDE = { order: { select: { publicId: true, reference: true } }, organisation: { select: { name: true } } } satisfies Prisma.SellMoreChargeInclude;
type ChargeRow = Prisma.SellMoreChargeGetPayload<{ include: typeof INCLUDE }>;

/** D08 "Fees & invoices" for the business, and the same charges for Saveful (CONTRACT B.7, §C). */
@Injectable()
export class SellMoreFeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly charges: SellMoreChargesService,
    private readonly settings: SellMoreSettingsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly tx: SellMoreTx,
    private readonly clock: SaversClock,
  ) {}

  async fees(caller: SellMoreCaller, asked?: string) {
    this.access.requireHeadOfficeView(caller);
    return this.month(caller.organisationId, asked, caller.isHeadOffice && !caller.viewOnly);
  }

  /** Also used by the reports, so every screen shows the same figures (R-SM-RPT-01). */
  async month(organisationId: number, asked: string | undefined, mayPay: boolean) {
    const now = this.clock.now();
    const b = await this.charges.billing(organisationId, now);
    const month = asked ?? monthOf(now, b.timezone);
    const profile = await this.prisma.sellMoreProfile.findUnique({ where: { organisationId } });
    const closed = await this.prisma.sellMoreMonthClose.findUnique({ where: { organisationId_month: { organisationId, month } } });
    const { salesMinor, commissionMinor } = await this.charges.monthTotals(organisationId, b, month);
    const due = profile && !closed && month <= monthOf(now, b.timezone) ? await this.charges.feeDue(profile, b, month) : false;
    const monthlyFeeMinor = closed ? closed.monthlyFeeMinor : due ? ((await this.charges.monthlyFee(organisationId, b, month)) ?? 0) : 0;
    const topUpMinor = closed ? closed.topUpMinor : topUp(monthlyFeeMinor, commissionMinor);
    const rows = await this.prisma.sellMoreCharge.findMany({ where: { organisationId, month }, select: { status: true, kind: true, taxMinor: true, totalMinor: true } });
    const paid = rows.filter((c) => c.status === C.PAID);
    const overdue = await this.prisma.sellMoreCharge.aggregate({ where: { organisationId, status: { in: [C.RETRYING, C.FAILED] } }, _sum: { totalMinor: true } });
    const card = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId } });
    const overdueMinor = overdue._sum.totalMinor ?? 0;
    return {
      month,
      salesMinor,
      commissionMinor,
      monthlyFeeMinor,
      /** The commission is at least the monthly fee */
      covered: topUpMinor === 0,
      topUpMinor,
      closed: closed !== null,
      /** The monthly fee applies to this month (R-SM-FEE-06) */
      started: closed !== null || due,
      taxMinor: paid.reduce((n, c) => n + c.taxMinor, 0),
      totalChargedMinor: paid.reduce((n, c) => n + c.totalMinor, 0),
      card: card?.providerPaymentMethodId && card.last4 ? { last4: card.last4, brand: card.brand } : null,
      invoicedMonthly: await this.settings.invoicedMonthly(organisationId, now),
      overdueMinor,
      blocked: Boolean(profile?.feesBlockedAt),
      currency: b.market.currency,
      actions: mayPay ? [...(overdueMinor > 0 && card?.providerPaymentMethodId ? ['PAY_NOW'] : []), 'SAVE_CARD'] : [],
    };
  }

  async list(caller: SellMoreCaller, q: ChargesQueryDto) {
    this.access.requireHeadOfficeView(caller);
    const where: Prisma.SellMoreChargeWhereInput = { organisationId: caller.organisationId, ...(q.month ? { month: q.month } : {}) };
    const p = pageOf(q);
    const [total, rows] = await Promise.all([this.prisma.sellMoreCharge.count({ where }), this.prisma.sellMoreCharge.findMany({ where, include: INCLUDE, orderBy: { id: 'desc' }, skip: p.skip, take: p.take })]);
    return paged(rows.map(chargeView), total, p);
  }

  async payNow(caller: SellMoreCaller, req: SellMoreRequest) {
    this.access.requireHeadOffice(caller);
    const card = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId: caller.organisationId } });
    if (!card?.providerPaymentMethodId) throw sellMoreError('CARD_REQUIRED');
    // The key only stops a double tap; the charges themselves can't be paid twice.
    const key = String(req.headers['idempotency-key'] ?? '');
    let first = false;
    await this.tx.once(req, caller.organisationId, 'fees.pay-now', { card: card.providerPaymentMethodId }, () => {
      first = true;
      return Promise.resolve(key);
    });
    // `overdueMinor` is still there when the card was refused again.
    if (first) await this.charges.retryNow(caller.organisationId);
    return this.fees(caller);
  }

  // ─── Saveful admin ───────────────────────────────────────────────────────

  async adminList(q: AdminChargesQueryDto) {
    const like = q.q?.trim() ? likePattern(q.q.trim()).slice(1, -1) : null;
    const where: Prisma.SellMoreChargeWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(like ? { OR: [{ organisation: { name: { contains: like, mode: 'insensitive' } } }, { order: { reference: { contains: like, mode: 'insensitive' } } }] } : {}),
    };
    const p = pageOf(q);
    const [total, rows] = await Promise.all([this.prisma.sellMoreCharge.count({ where }), this.prisma.sellMoreCharge.findMany({ where, include: INCLUDE, orderBy: { id: 'desc' }, skip: p.skip, take: p.take })]);
    return paged(rows.map((c) => this.adminView(c)), total, p);
  }

  /** Commission and credits of one order, for the admin order page. */
  async adminForOrder(orderId: number) {
    const rows = await this.prisma.sellMoreCharge.findMany({ where: { orderId }, include: INCLUDE, orderBy: { id: 'asc' } });
    return rows.map((c) => this.adminView(c));
  }

  async adminRetry(publicId: string, reason: string, actor: ModuleSwitchActor) {
    const c = await this.one(publicId);
    if (!UNPAID.includes(c.status) || c.kind === K.CREDIT) throw sellMoreError('WRONG_STATUS', null, { status: c.status });
    await this.audit(this.prisma, actor, c, 'sell_more.charge_retried', reason, { status: c.status });
    await this.charges.collect(c.id, true);
    return this.adminView(await this.one(publicId));
  }

  /** R-SM-FEE-12: before it is paid. */
  async waive(publicId: string, reason: string, actor: ModuleSwitchActor) {
    const c = await this.claim(publicId, (x) => UNPAID.includes(x.status) || (x.status === C.INVOICED && !x.providerInvoiceId), 'This fee was already paid or invoiced. Give a credit instead.');
    try {
      if (c.providerInvoiceId) {
        // One invoice for a whole month can't be cancelled for one of its fees.
        if (c.statementKey) throw sellMoreError('WRONG_STATUS', 'This fee is on a monthly invoice. Give a credit instead.');
        await this.provider.voidServiceInvoice(c.providerInvoiceId);
        const now = await this.provider.getServiceInvoice(c.providerInvoiceId).catch(() => null);
        if (now?.status === 'PAID') {
          await this.charges.syncInvoice(c.providerInvoiceId);
          throw sellMoreError('WRONG_STATUS', 'This fee was just paid. Give a credit instead.');
        }
      }
      await this.tx.run(async (tx, after) => {
        await tx.sellMoreCharge.update({ where: { id: c.id }, data: { status: C.WAIVED, nextTryAt: null, note: reason } });
        await this.audit(tx, actor, c, 'sell_more.charge_waived', reason, { amountMinor: c.amountMinor });
        await this.charges.unblockIfPaid(tx, after, c.organisationId, actor.userId);
      });
    } finally {
      await this.unlock(c.id);
    }
    return this.adminView(await this.one(publicId));
  }

  /** Gives back part or all of an invoiced fee, as a credit note and a refund to the card. */
  async credit(publicId: string, dto: CreditDto, reason: string, actor: ModuleSwitchActor) {
    const c = await this.claim(publicId, (x) => x.kind !== K.CREDIT && x.providerInvoiceId !== null && x.status !== C.WAIVED, 'Only an invoiced fee can be credited.');
    try {
      const left = c.amountMinor - c.creditedMinor;
      const asked = dto.amountMinor ?? left;
      if (left < 1 || asked > left) throw sellMoreError('INVALID_PRICE', 'You can’t credit more than was charged.', { leftMinor: left });
      const key = `credit:${c.id}:${c.creditedMinor}`;
      const note = await this.provider.creditServiceInvoice({ invoiceId: c.providerInvoiceId ?? '', amountMinor: asked, tax: await this.charges.tax(c), description: `Credit: ${c.description}`, idempotencyKey: `sell-more:${key}` });
      // Normally what was asked. If an earlier try reached Stripe but not our database, that one is recorded now.
      const { amountMinor } = note;
      const now = this.clock.now();
      await this.tx.run(async (tx) => {
        await tx.sellMoreCharge.create({
          data: {
            dedupeKey: key,
            organisationId: c.organisationId,
            kind: K.CREDIT,
            status: C.PAID,
            orderId: c.orderId,
            creditOfId: c.id,
            month: c.month,
            description: `Credit: ${c.description}`,
            amountMinor: -amountMinor,
            taxRateBps: c.taxRateBps,
            taxMinor: -note.taxMinor,
            totalMinor: -(amountMinor + note.taxMinor),
            currency: c.currency,
            marketCode: c.marketCode,
            providerInvoiceId: c.providerInvoiceId,
            invoiceUrl: c.invoiceUrl,
            paidAt: now,
            note: reason,
          },
        });
        await tx.sellMoreCharge.update({ where: { id: c.id }, data: { creditedMinor: { increment: amountMinor } } });
        await this.audit(tx, actor, c, 'sell_more.charge_credited', reason, { creditedMinor: amountMinor });
      });
      // Credited in full before it was paid: Stripe closes the invoice.
      if (c.status !== C.PAID && c.providerInvoiceId) await this.charges.syncInvoice(c.providerInvoiceId);
      if (amountMinor !== asked) throw sellMoreError('WRONG_STATUS', 'An earlier credit for this fee had already gone through and is now shown here. Check the amount before you give another one.', { creditedMinor: amountMinor });
    } finally {
      await this.unlock(c.id);
    }
    return this.adminView(await this.one(publicId));
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /** Same lock as the collecting job, so a fee is never waived while it is being paid. */
  private async claim(publicId: string, allowed: (c: ChargeRow) => boolean, message: string): Promise<ChargeRow> {
    const c = await this.one(publicId);
    if (!allowed(c)) throw sellMoreError('WRONG_STATUS', message, { status: c.status });
    const locked = await this.prisma.sellMoreCharge.updateMany({ where: { id: c.id, lockedAt: null, status: c.status, creditedMinor: c.creditedMinor }, data: { lockedAt: this.clock.now() } });
    if (!locked.count) throw sellMoreError('VERSION_CONFLICT', 'This fee is being charged right now. Try again in a moment.');
    return c;
  }

  private async unlock(id: number): Promise<void> {
    await this.prisma.sellMoreCharge.update({ where: { id }, data: { lockedAt: null } });
  }

  private async one(publicId: string): Promise<ChargeRow> {
    const c = await this.prisma.sellMoreCharge.findUnique({ where: { publicId }, include: INCLUDE });
    if (!c) throw sellMoreError('NOT_FOUND');
    return c;
  }

  private adminView(c: ChargeRow) {
    const open = UNPAID.includes(c.status) && c.kind !== K.CREDIT;
    const creditable = c.kind !== K.CREDIT && c.providerInvoiceId !== null && c.status !== C.WAIVED && c.amountMinor > c.creditedMinor;
    return {
      ...chargeView(c),
      organisationId: c.organisationId,
      businessName: c.organisation.name,
      attempts: c.attempts,
      failureReason: c.failureReason,
      creditedMinor: c.creditedMinor,
      note: c.note,
      actions: [...(open ? ['RETRY'] : []), ...((open && !(c.statementKey && c.providerInvoiceId)) || (c.status === C.INVOICED && !c.providerInvoiceId) ? ['WAIVE'] : []), ...(creditable ? ['CREDIT'] : [])],
    };
  }

  private async audit(db: Parameters<typeof adminAudit>[0], actor: ModuleSwitchActor, c: ChargeRow, action: string, reason: string, after: Prisma.InputJsonObject): Promise<void> {
    await adminAudit(db, actor, {
      organisationId: c.organisationId,
      area: AuditArea.SELL_MORE,
      action,
      entityType: 'SellMoreCharge',
      entityId: c.id,
      entityLabel: c.order?.reference ?? c.description,
      before: { status: c.status, creditedMinor: c.creditedMinor },
      after,
      reason,
      summary: `${c.description}: ${action.split('_').pop() ?? action}`,
    });
  }
}

function chargeView(c: ChargeRow) {
  return {
    id: c.publicId,
    kind: c.kind,
    description: c.description,
    orderId: c.order?.publicId ?? null,
    orderReference: c.order?.reference ?? null,
    month: c.month,
    amountMinor: c.amountMinor,
    taxMinor: c.taxMinor,
    totalMinor: c.totalMinor,
    currency: c.currency,
    status: c.status,
    nextTryAt: c.nextTryAt?.toISOString() ?? null,
    invoiceUrl: c.invoiceUrl,
    createdAt: c.createdAt.toISOString(),
    paidAt: c.paidAt?.toISOString() ?? null,
  };
}

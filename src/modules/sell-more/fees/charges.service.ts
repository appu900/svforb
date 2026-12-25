import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ModuleKey, Prisma, SellMoreCharge, SellMoreChargeKind, SellMoreChargeStatus, SellMoreOrder, SellMoreProfile, SellMoreVerificationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { BusinessPaymentMethodService } from '../../payments/business-payment-method.service';
import { PAYMENT_PROVIDER, PaymentProvider, ServiceInvoiceInfo } from '../../payments/payment-provider.interface';
import { PaymentEventsHub } from '../../payments/webhooks/payment-events.hub';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreBusinessHooks } from '../access/business-hooks';
import { After, SellMoreTx, Tx } from '../common/sell-more-tx';
import { SellMoreLive } from '../common/live';
import { money } from '../common/views';
import { DEFAULT_TIMEZONE } from '../inventory/lots.service';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { SellMoreNotices } from '../notices/notice.service';
import { SellMoreOrderLifecycle } from '../orders/order-lifecycle.service';
import { errorCodeOf } from '../sell-more.errors';
import { SellMoreMarket, SellMoreSettingsService } from '../settings/sell-more-settings.service';
import { addMonths, firstFeeMonth, monthLabel, monthOf, monthStart, nextTry, taxOn, topUp } from './months';

const C = SellMoreChargeStatus;
const K = SellMoreChargeKind;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** A worker that died while talking to Stripe: its charge is taken over after this long. */
const LOCK_MS = 10 * MINUTE_MS;
const STATEMENT_DUE_DAYS = 14;
const STATEMENT_MAX_LINES = 200;
/** Due, or due again. */
export const UNPAID: SellMoreChargeStatus[] = [C.SCHEDULED, C.RETRYING, C.FAILED];

export interface SellerBilling {
  timezone: string;
  market: SellMoreMarket;
}

/**
 * Saveful's own fees (SPEC §9): commission on what a buyer accepted, the month-end top-up to the monthly fee, and an
 * onboarding fee. Each is one row, written once (unique `dedupeKey`), and one Stripe invoice, found again by the same key,
 * so nothing that runs twice or dies half-way can charge twice (R-SM-FEE-07). Never uses `BusinessCharge` (R-SM-FEE-11).
 */
@Injectable()
export class SellMoreChargesService implements OnModuleInit {
  private readonly logger = new Logger(SellMoreChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: SellMoreTx,
    private readonly orders: SellMoreOrderLifecycle,
    private readonly settings: SellMoreSettingsService,
    private readonly cards: BusinessPaymentMethodService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly events: PaymentEventsHub,
    private readonly hooks: SellMoreBusinessHooks,
    private readonly notices: SellMoreNotices,
    private readonly live: SellMoreLive,
    private readonly jobs: SellMoreJobRegistry,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.orders.registerCompletedHandler({ onOrderCompleted: (tx, after, o) => this.commission(tx, after, o) });
    this.events.registerServiceInvoices({
      onServiceInvoice: (invoiceId) => this.syncInvoice(invoiceId),
      onPaymentMethodSaved: async (organisationId) => {
        await this.retryNow(organisationId);
      },
    });
    this.jobs.register({ name: 'fees.collect', everyMs: MINUTE_MS, run: () => this.collectDue() });
    this.jobs.register({ name: 'fees.month-end', everyMs: HOUR_MS, run: () => this.closeMonths() });
    this.jobs.register({ name: 'fees.check', everyMs: DAY_MS, run: () => this.checkInvoices() });
  }

  // ─── What is owed ────────────────────────────────────────────────────────

  /** R-SM-FEE-04: in the transaction that completes the order. The rule was fixed when the order was made. */
  private async commission(tx: Tx, after: After, o: SellMoreOrder): Promise<void> {
    if (!o.commissionMinor) return;
    const now = o.completedAt ?? this.clock.now();
    const billing = await this.billing(o.sellerOrganisationId, now, tx);
    await this.add(tx, o.sellerOrganisationId, billing, {
      dedupeKey: `commission:${o.id}`,
      kind: K.COMMISSION,
      orderId: o.id,
      month: monthOf(now, billing.timezone),
      description: `Sell More commission: ${o.reference}, ${o.title}`,
      amountMinor: o.commissionMinor,
    });
    after(() => this.live.emit(o.sellerOrganisationId, 'charge.changed', {}));
  }

  private async add(
    tx: Tx,
    organisationId: number,
    b: SellerBilling,
    x: { dedupeKey: string; kind: SellMoreChargeKind; orderId?: number; month: string; description: string; amountMinor: number },
  ): Promise<void> {
    const now = this.clock.now();
    const monthly = await this.settings.invoicedMonthly(organisationId, now, tx);
    const taxMinor = taxOn(x.amountMinor, b.market.taxRateBps);
    await tx.sellMoreCharge.createMany({
      data: [
        {
          ...x,
          organisationId,
          marketCode: b.market.code,
          currency: b.market.currency,
          taxRateBps: b.market.taxRateBps,
          taxMinor,
          totalMinor: x.amountMinor + taxMinor,
          createdAt: now,
          // R-SM-FEE-09: collected on one invoice after the month has ended.
          ...(monthly ? { status: C.INVOICED, statementKey: `${organisationId}:${x.month}` } : { status: C.SCHEDULED, nextTryAt: now }),
        },
      ],
      skipDuplicates: true,
    });
  }

  /** One time zone and market per seller, so a month means the same for all its sites. */
  async billing(organisationId: number, at: Date, db: Tx | PrismaService = this.prisma): Promise<SellerBilling> {
    const market = await this.settings.market(await this.settings.marketCodeFor(organisationId, db), at, db);
    const org = await db.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { timezone: true } });
    return { market, timezone: org.timezone || market.timezone || DEFAULT_TIMEZONE };
  }

  // ─── Month end (R-SM-FEE-05, R-SM-FEE-06) ────────────────────────────────

  async closeMonths(): Promise<void> {
    const sellers = await this.prisma.sellMoreProfile.findMany({ where: { sellerApprovedAt: { not: null } }, orderBy: { id: 'asc' } });
    await this.jobs.each('Sell More month end', sellers, async (p) => {
      await this.onboarding(p);
      const now = this.clock.now();
      const b = await this.billing(p.organisationId, now);
      // An hour of slack, so an order confirmed at 23:59 is in its month. Missed months are caught up.
      const current = monthOf(new Date(now.getTime() - HOUR_MS), b.timezone);
      for (const back of [3, 2, 1]) await this.closeMonth(p, b, addMonths(current, -back));
      await this.statement(p.organisationId, current);
    });
  }

  private async closeMonth(p: SellMoreProfile, b: SellerBilling, month: string): Promise<void> {
    const first = await this.firstMonth(p, b);
    if (first === null || month < first) return;
    const done = await this.prisma.sellMoreMonthClose.findUnique({ where: { organisationId_month: { organisationId: p.organisationId, month } }, select: { id: true } });
    if (done) return;
    // A month without a fee is closed too, at zero: switching the module on again later must not bill it after all.
    const monthlyFeeMinor = (await this.feeDue(p, b, month)) ? await this.monthlyFee(p.organisationId, b, month) : 0;
    if (monthlyFeeMinor === null) return;
    const { salesMinor, commissionMinor } = await this.monthTotals(p.organisationId, b, month);
    const topUpMinor = topUp(monthlyFeeMinor, commissionMinor);
    await this.tx.run(async (tx) => {
      const made = await tx.sellMoreMonthClose.createMany({ data: [{ organisationId: p.organisationId, month, salesMinor, commissionMinor, monthlyFeeMinor, topUpMinor, currency: b.market.currency }], skipDuplicates: true });
      if (!made.count || topUpMinor === 0) return;
      await this.add(tx, p.organisationId, b, { dedupeKey: `topup:${p.organisationId}:${month}`, kind: K.TOP_UP, month, description: `Sell More monthly fee, ${monthLabel(month)} (after commission)`, amountMinor: topUpMinor });
    });
  }

  /** The first month with a monthly fee; null before approval as a seller. */
  private async firstMonth(p: SellMoreProfile, b: SellerBilling): Promise<string | null> {
    if (!p.sellerApprovedAt) return null;
    const { settings } = await this.settings.market(b.market.code, p.sellerApprovedAt).catch(() => b.market);
    return firstFeeMonth(p.sellerApprovedAt, b.timezone, settings.freeMonths);
  }

  /** Is there a monthly fee for this month? Not before the 1st after approval, and not once the module was off all month. */
  async feeDue(p: SellMoreProfile, b: SellerBilling, month: string): Promise<boolean> {
    const first = await this.firstMonth(p, b);
    if (first === null || month < first) return false;
    const start = monthStart(month, b.timezone);
    const module = await this.prisma.orgModule.findUnique({ where: { organisationId_module: { organisationId: p.organisationId, module: ModuleKey.SELL_MORE } } });
    if (!module || (!module.enabled && module.updatedAt < start)) return false;
    const v = await this.prisma.organisationVerification.findUnique({ where: { organisationId: p.organisationId }, select: { sellMoreStatus: true } });
    // Suspended for the whole month: nothing could be sold.
    return !(v?.sellMoreStatus === SellMoreVerificationStatus.SUSPENDED && p.reviewedAt && p.reviewedAt < start);
  }

  /** null when no rate is active: then nothing is charged (R-SM-FEE-01). */
  async monthlyFee(organisationId: number, b: SellerBilling, month: string): Promise<number | null> {
    try {
      return await this.settings.monthlyFee(organisationId, b.market.code, monthStart(month, b.timezone));
    } catch (err) {
      if (errorCodeOf(err) === 'SELL_MORE_FEE_NOT_SET') return null;
      throw err;
    }
  }

  /** Accepted sales and their commission, whether it was paid or not (so nobody pays the difference twice). */
  async monthTotals(organisationId: number, b: SellerBilling, month: string): Promise<{ salesMinor: number; commissionMinor: number; orders: number }> {
    const sum = await this.prisma.sellMoreOrder.aggregate({
      where: { sellerOrganisationId: organisationId, status: 'COMPLETED', completedAt: { gte: monthStart(month, b.timezone), lt: monthStart(addMonths(month, 1), b.timezone) } },
      _sum: { acceptedMinor: true, commissionMinor: true },
      _count: { _all: true },
    });
    return { salesMinor: sum._sum.acceptedMinor ?? 0, commissionMinor: sum._sum.commissionMinor ?? 0, orders: sum._count._all };
  }

  private async onboarding(p: SellMoreProfile): Promise<void> {
    if (!p.sellerApprovedAt) return;
    const dedupeKey = `onboarding:${p.organisationId}`;
    if (await this.prisma.sellMoreCharge.findUnique({ where: { dedupeKey }, select: { id: true } })) return;
    const b = await this.billing(p.organisationId, this.clock.now());
    const amountMinor = await this.settings.onboardingFee(p.organisationId, b.market.code, p.sellerApprovedAt);
    if (amountMinor < 1) return;
    await this.tx.run((tx) => this.add(tx, p.organisationId, b, { dedupeKey, kind: K.ONBOARDING, month: monthOf(this.clock.now(), b.timezone), description: 'Sell More onboarding fee', amountMinor }));
  }

  /** R-SM-FEE-09: one emailed invoice per finished month. */
  private async statement(organisationId: number, currentMonth: string): Promise<void> {
    const open = await this.prisma.sellMoreCharge.findMany({ where: { organisationId, status: C.INVOICED, providerInvoiceId: null, month: { lt: currentMonth }, kind: { not: K.CREDIT } }, orderBy: { id: 'asc' } });
    for (const key of new Set(open.map((c) => c.statementKey ?? ''))) {
      const p = await this.prisma.sellMoreProfile.findUniqueOrThrow({ where: { organisationId }, select: { contactEmail: true } });
      if (!p.contactEmail) {
        this.alert('SELL_MORE_STATEMENT_NO_EMAIL', { organisationId });
        return;
      }
      // The same lock as waiving a fee, so nothing on the invoice can be waived while it is being made. If Stripe doesn't
      // answer the lock stays: the invoice may exist, and the next run finds it again.
      const now = this.clock.now();
      const wanted = open.filter((c) => (c.statementKey ?? '') === key).map((c) => c.id);
      const locked = await this.prisma.sellMoreCharge.updateManyAndReturn({ where: { id: { in: wanted }, status: C.INVOICED, providerInvoiceId: null, OR: this.unlocked(now) }, data: { lockedAt: now } });
      const rows = locked.sort((x, y) => x.id - y.id);
      if (!rows.length) continue;
      const [first] = rows;
      const lines =
        rows.length <= STATEMENT_MAX_LINES
          ? rows.map((c) => ({ description: c.description, amountMinor: c.amountMinor }))
          : [{ description: `Sell More fees for ${monthLabel(first.month)}: ${rows.length} items, listed in Saveful`, amountMinor: rows.reduce((n, c) => n + c.amountMinor, 0) }];
      const invoice = await this.provider.createServiceInvoice({
        customerId: await this.cards.customerFor(organisationId),
        organisationId,
        currency: first.currency,
        lines,
        tax: await this.tax(first),
        collect: { by: 'EMAIL', dueDays: STATEMENT_DUE_DAYS, email: p.contactEmail },
        // The first row makes the key the same after a crash, and different for a late extra invoice of that month.
        key: `statement:${key}:${first.id}`,
        since: first.createdAt,
      });
      await this.prisma.sellMoreCharge.updateMany({
        where: { id: { in: rows.map((c) => c.id) }, providerInvoiceId: null },
        data: { providerInvoiceId: invoice.id, invoiceUrl: invoice.url, nextTryAt: new Date(now.getTime() + STATEMENT_DUE_DAYS * DAY_MS), lockedAt: null },
      });
    }
  }

  // ─── Collecting (R-SM-FEE-07, R-SM-FEE-08) ───────────────────────────────

  /** Free, or held by a worker that stopped half way. */
  private unlocked(now: Date): Prisma.SellMoreChargeWhereInput[] {
    return [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - LOCK_MS) } }];
  }

  async collectDue(): Promise<void> {
    const now = this.clock.now();
    const due = await this.prisma.sellMoreCharge.findMany({
      where: { status: { in: [C.SCHEDULED, C.RETRYING, C.INVOICED] }, nextTryAt: { lte: now }, OR: this.unlocked(now) },
      select: { id: true },
      orderBy: [{ nextTryAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    await this.jobs.each('Sell More charge', due, ({ id }) => this.collect(id));
  }

  /** Tries one charge now. Only one worker at a time gets it. `manual`: someone asked for it (pay now, new card, admin). */
  async collect(id: number, manual = false): Promise<void> {
    const now = this.clock.now();
    const claimed = await this.prisma.sellMoreCharge.updateMany({
      where: { id, status: { in: [...UNPAID, C.INVOICED] }, kind: { not: K.CREDIT }, OR: this.unlocked(now), ...(manual ? {} : { nextTryAt: { lte: now } }) },
      data: { lockedAt: now },
    });
    // Also when a fee on the same monthly invoice was tried a moment ago: that attempt counted for all of them.
    if (!claimed.count) return;
    try {
      const c = await this.prisma.sellMoreCharge.findUniqueOrThrow({ where: { id } });
      if (c.status === C.INVOICED && !c.providerInvoiceId) return; // waits for its month
      const card = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId: c.organisationId } });
      let invoice = c.providerInvoiceId ? await this.provider.getServiceInvoice(c.providerInvoiceId) : null;
      if (!invoice && !card?.providerPaymentMethodId) {
        await this.failed([c], 'no_saved_card');
        return;
      }
      if (!invoice) {
        invoice = await this.provider.createServiceInvoice({
          customerId: await this.cards.customerFor(c.organisationId),
          organisationId: c.organisationId,
          currency: c.currency,
          lines: [{ description: c.description, amountMinor: c.amountMinor }],
          tax: await this.tax(c),
          collect: { by: 'CARD' },
          key: c.dedupeKey,
          since: c.createdAt,
        });
        // Saved before any money moves; the tax is what the invoice says.
        await this.prisma.sellMoreCharge.update({ where: { id }, data: { providerInvoiceId: invoice.id, invoiceUrl: invoice.url, taxMinor: invoice.taxMinor, totalMinor: invoice.totalMinor } });
      }
      // The customer pays a monthly statement; the card is only used for it when someone asks.
      const useCard = manual || c.statementKey === null;
      if (invoice.status === 'OPEN' && card?.providerPaymentMethodId && useCard) {
        invoice = await this.provider.payServiceInvoice(invoice.id, card.providerPaymentMethodId, `sell-more:pay:${invoice.id}:${c.attempts}`);
      }
      await this.settle(invoice, useCard ? 'no_saved_card' : 'statement_overdue');
    } finally {
      await this.prisma.sellMoreCharge.updateMany({ where: { id, lockedAt: now }, data: { lockedAt: null } });
    }
  }

  /** Webhook: read the invoice again and follow it. */
  async syncInvoice(invoiceId: string): Promise<void> {
    const invoice = await this.provider.getServiceInvoice(invoiceId);
    // A refusal is recorded by the attempt itself; a webhook about it must not count it twice.
    if (invoice.status === 'PAID') await this.settle(invoice, null);
  }

  private async settle(invoice: ServiceInvoiceInfo, reason: string | null): Promise<void> {
    const rows = await this.prisma.sellMoreCharge.findMany({ where: { providerInvoiceId: invoice.id, kind: { not: K.CREDIT } }, orderBy: { id: 'asc' } });
    if (!rows.length) return;
    if (invoice.status === 'PAID') await this.paid(rows);
    else if (invoice.status === 'PROCESSING') await this.prisma.sellMoreCharge.updateMany({ where: { id: { in: rows.map((c) => c.id) } }, data: { nextTryAt: new Date(this.clock.now().getTime() + DAY_MS) } });
    else if (invoice.status === 'VOID') await this.prisma.sellMoreCharge.updateMany({ where: { id: { in: rows.map((c) => c.id) }, status: { in: [...UNPAID, C.INVOICED] } }, data: { status: C.WAIVED, nextTryAt: null, note: 'Invoice cancelled' } });
    else await this.failed(rows, invoice.failureReason ?? reason ?? 'not_paid');
  }

  private async paid(rows: SellMoreCharge[]): Promise<void> {
    const now = this.clock.now();
    const { organisationId } = rows[0];
    await this.tx.run(async (tx, after) => {
      const moved = await tx.sellMoreCharge.updateMany({ where: { id: { in: rows.map((c) => c.id) }, status: { in: [...UNPAID, C.INVOICED] } }, data: { status: C.PAID, paidAt: now, nextTryAt: null, failureReason: null } });
      if (!moved.count) return;
      await tx.sellMoreChargeAttempt.createMany({ data: rows.map((c) => ({ chargeId: c.id, attempt: c.attempts + 1, outcome: 'PAID', createdAt: now })) });
      await this.unblockIfPaid(tx, after, organisationId, null);
      after(() => this.live.emit(organisationId, 'charge.changed', {}));
    });
  }

  private async failed(rows: SellMoreCharge[], reason: string): Promise<void> {
    const now = this.clock.now();
    const { organisationId, currency } = rows[0];
    // Rows on one invoice fail together and share their attempts.
    const failures = rows[0].attempts + 1;
    await this.tx.run(async (tx, after) => {
      const first = await tx.sellMoreChargeAttempt.findFirst({ where: { chargeId: rows[0].id, outcome: 'FAILED' }, orderBy: { id: 'asc' }, select: { createdAt: true } });
      const next = nextTry(first?.createdAt ?? now, now);
      const moved = await tx.sellMoreCharge.updateMany({
        where: { id: { in: rows.map((c) => c.id) }, status: { in: [...UNPAID, C.INVOICED] }, attempts: rows[0].attempts },
        data: { status: next ? C.RETRYING : C.FAILED, attempts: failures, nextTryAt: next, failedAt: now, failureReason: reason },
      });
      if (!moved.count) return;
      await tx.sellMoreChargeAttempt.createMany({ data: rows.map((c) => ({ chargeId: c.id, attempt: failures, outcome: 'FAILED', failureReason: reason, createdAt: now })) });
      await this.notices.add(tx, {
        type: 'SELL_MORE_CHARGE_FAILED',
        organisationId,
        siteId: null,
        dedupeKey: `charge-failed:${rows[0].publicId}:${failures}`,
        data: { amount: money(rows.reduce((n, c) => n + c.totalMinor, 0), currency), last: !next },
      });
      if (!next) {
        const blocked = await tx.sellMoreProfile.updateMany({ where: { organisationId, feesBlockedAt: null }, data: { feesBlockedAt: now } });
        if (blocked.count) await this.hooks.blocked(tx, after, { organisationId, reason: 'FEES_OVERDUE', actorUserId: null });
      }
      after(() => this.live.emit(organisationId, 'charge.changed', {}));
    });
    this.logger.warn(JSON.stringify({ msg: 'sell more charge failed', organisationId, charges: rows.map((c) => c.publicId), failures, reason }));
  }

  /** Everything that ran out of tries is settled: listings paused for it come back. */
  async unblockIfPaid(tx: Tx, after: After, organisationId: number, actorUserId: number | null): Promise<void> {
    if (await tx.sellMoreCharge.count({ where: { organisationId, status: C.FAILED } })) return;
    const freed = await tx.sellMoreProfile.updateMany({ where: { organisationId, feesBlockedAt: { not: null } }, data: { feesBlockedAt: null } });
    if (freed.count) await this.hooks.unblocked(tx, after, { organisationId, reason: 'FEES_OVERDUE', actorUserId });
  }

  /** "Pay now" and a new card: everything refused before is tried at once. Returns how many are still open. */
  async retryNow(organisationId: number): Promise<number> {
    const rows = await this.prisma.sellMoreCharge.findMany({ where: { organisationId, status: { in: [C.RETRYING, C.FAILED] }, kind: { not: K.CREDIT } }, select: { id: true, providerInvoiceId: true }, orderBy: { id: 'asc' } });
    const seen = new Set<string>();
    for (const r of rows) {
      // Charges on one statement are paid with one payment.
      if (r.providerInvoiceId && seen.has(r.providerInvoiceId)) continue;
      if (r.providerInvoiceId) seen.add(r.providerInvoiceId);
      await this.collect(r.id, true);
    }
    return this.prisma.sellMoreCharge.count({ where: { organisationId, status: { in: [C.RETRYING, C.FAILED] } } });
  }

  // ─── Daily check ─────────────────────────────────────────────────────────

  /** Our rows against the invoices at Stripe. A difference is never repaired silently: it is logged for a person. */
  async checkInvoices(): Promise<{ checked: number; wrong: number }> {
    const since = new Date(this.clock.now().getTime() - 2 * DAY_MS);
    const rows = await this.prisma.sellMoreCharge.findMany({ where: { providerInvoiceId: { not: null }, updatedAt: { gte: since }, kind: { not: K.CREDIT } }, orderBy: { id: 'asc' }, take: 5000 });
    const byInvoice = new Map<string, SellMoreCharge[]>();
    for (const c of rows) byInvoice.set(c.providerInvoiceId ?? '', []);
    for (const c of await this.prisma.sellMoreCharge.findMany({ where: { providerInvoiceId: { in: [...byInvoice.keys()] }, kind: { not: K.CREDIT } } })) byInvoice.get(c.providerInvoiceId ?? '')?.push(c);
    let wrong = 0;
    await this.jobs.each('Sell More invoice check', [...byInvoice], async ([invoiceId, charges]) => {
      const invoice = await this.provider.getServiceInvoice(invoiceId);
      const amountMinor = charges.reduce((n, c) => n + c.amountMinor, 0);
      const paid = charges.every((c) => c.status === C.PAID);
      if (invoice.status === 'PAID' && !paid) await this.settle(invoice, null); // the webhook was missed
      else if (invoice.amountMinor !== amountMinor || (paid && invoice.status !== 'PAID') || Math.abs(invoice.totalMinor - charges.reduce((n, c) => n + c.totalMinor, 0)) > charges.length - 1) {
        wrong++;
        this.alert('SELL_MORE_INVOICE_MISMATCH', { invoiceId, charges: charges.map((c) => c.publicId), expected: amountMinor, actual: invoice.amountMinor, status: invoice.status });
      }
    });
    return { checked: byInvoice.size, wrong };
  }

  async tax(c: Pick<SellMoreCharge, 'marketCode' | 'taxRateBps'>, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const m = await db.market.findUniqueOrThrow({ where: { code: c.marketCode }, select: { taxName: true } });
    return { name: m.taxName, rateBps: c.taxRateBps, marketCode: c.marketCode };
  }

  private alert(alert: string, data: object): void {
    this.logger.error(JSON.stringify({ alert, ...data }));
  }
}

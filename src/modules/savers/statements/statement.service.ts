import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, SaversActivationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { CsvColumn, csvExport, csvFilename } from '../insights/csv';
import { InsightsQuery, PaymentRow, PaymentTotals } from '../insights/insights.query';
import { InsightsScopeService, localDateIn, PLATFORM_TIMEZONE } from '../insights/insights-scope';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../notifications/savers-business-notifier';
import { ProductCaller } from '../products/product-access';
import { SaversClock } from '../savers-clock';

/** One payment row as stored in a statement (B22 row without the internal id; dates as ISO strings). */
export interface StatementRow {
  orderId: string;
  reference: string;
  siteName: string;
  date: string;
  grossMinor: number;
  feeMinor: number;
  commissionMinor: number;
  adjustmentsMinor: number;
  netMinor: number;
  donationMinor: number;
  status: string;
}

export type StatementTotals = Omit<PaymentTotals, 'savefulNetMinor'>;

/** Most rows one statement holds (a whole month of one organisation); beyond this the job logs and stops. */
const MAX_ROWS = 100_000;
const PAGE = 5_000;
/** Statements whose email failed are retried for this long. */
const EMAIL_RETRY_DAYS = 7;

/** The month before `localDate` (YYYY-MM-DD) as YYYY-MM, with its first and last day. */
export function previousMonth(localDate: string): { period: string; from: string; to: string } {
  let y = Number(localDate.slice(0, 4));
  let m = Number(localDate.slice(5, 7)) - 1;
  if (m === 0) {
    m = 12;
    y--;
  }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { period: `${y}-${mm}`, from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

const COLUMNS: CsvColumn<StatementRow>[] = [
  { header: 'date', value: (r) => r.date },
  { header: 'reference', value: (r) => r.reference },
  { header: 'site', value: (r) => r.siteName },
  { header: 'status', value: (r) => r.status },
  { header: 'grossMinor', value: (r) => r.grossMinor },
  { header: 'adjustmentsMinor', value: (r) => r.adjustmentsMinor },
  { header: 'feeMinor', value: (r) => r.feeMinor },
  { header: 'commissionMinor', value: (r) => r.commissionMinor },
  { header: 'netMinor', value: (r) => r.netMinor },
  { header: 'donatedBySavefulMinor', value: (r) => r.donationMinor },
];

/**
 * Monthly Savers statement (S13 task 5, R-PAY-07, CONTRACT B.11). Hourly job: for every organisation that activated
 * Savers, once its local date reaches the 1st, the previous month's statement is written per currency with
 * activity, from the same payments query as B22 (so a statement equals B22 for that month), then emailed to the
 * organisation's admins with the CSV attached. Exactly once per (organisation, month, currency): unique index.
 */
@Injectable()
export class StatementService {
  private readonly logger = new Logger(StatementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly query: InsightsQuery,
    private readonly scopes: InsightsScopeService,
    private readonly markets: MarketSettingsService,
    private readonly clock: SaversClock,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
  ) {}

  /** The job. Never throws: one organisation's failure is logged and retried next hour. */
  async runDue(): Promise<{ created: number; emailed: number }> {
    let created = 0;
    const orgs = await this.prisma.saversActivation.findMany({
      where: { status: { in: [SaversActivationStatus.ACTIVE, SaversActivationStatus.SUSPENDED] } },
      select: { organisationId: true },
      orderBy: { organisationId: 'asc' },
    });
    for (const { organisationId } of orgs) {
      try {
        created += await this.generateFor(organisationId);
      } catch (err) {
        this.logger.error(`Savers statement for organisation ${organisationId} failed: ${(err as Error).message}`);
      }
    }
    const emailed = await this.emailPending();
    return { created, emailed };
  }

  /** Writes the previous month's statements of one organisation if its local month has turned. Returns how many. */
  async generateFor(organisationId: number): Promise<number> {
    const tzRaw = await this.markets.orgTimezone(organisationId);
    const timezone = tzRaw ?? PLATFORM_TIMEZONE;
    const month = previousMonth(localDateIn(this.clock.now(), timezone));
    // Currencies with orders collected around that month (index organisationId, collectionStart): a final outcome in
    // the month belongs to an order whose collection is at most a few weeks earlier (refunds, disputes) or a day
    // later (time zones). paymentTotals then decides whether the month really has activity in that currency.
    const fromUtc = new Date(Date.parse(`${month.from}T00:00:00Z`) - 120 * 86_400_000);
    const toUtc = new Date(Date.parse(`${month.to}T00:00:00Z`) + 2 * 86_400_000);
    const currencies = await this.prisma.$queryRaw<{ currency: string }[]>`
      SELECT DISTINCT o."currency" FROM "savers_orders" o
      WHERE o."organisationId" = ${organisationId} AND o."collectionStart" >= ${fromUtc} AND o."collectionStart" < ${toUtc}`;
    let created = 0;
    for (const { currency } of currencies) {
      const exists = await this.prisma.saversStatement.findUnique({
        where: { organisationId_period_currency: { organisationId, period: month.period, currency } },
        select: { id: true },
      });
      if (exists) continue;
      const scope = this.scopes.forOrganisation(organisationId, currency, timezone, { from: month.from, to: month.to });
      const totals = await this.query.paymentTotals(scope);
      if (totals.orders === 0) continue; // no Savers activity in that currency that month: no statement
      const rows: StatementRow[] = [];
      for (let skip = 0; skip < MAX_ROWS; skip += PAGE) {
        const page = await this.query.paymentRows(scope, { skip, take: PAGE });
        rows.push(...page.rows.map(toRow));
        if (rows.length >= page.total || page.rows.length < PAGE) break;
      }
      if (rows.length < totals.orders) {
        this.logger.error(`Savers statement ${organisationId}/${month.period}/${currency}: ${totals.orders} orders, more than ${MAX_ROWS} rows`);
        continue;
      }
      const { savefulNetMinor: _internal, ...stored } = totals;
      try {
        await this.prisma.saversStatement.create({
          data: {
            organisationId,
            period: month.period,
            currency,
            timezone,
            totalsJson: stored as unknown as Prisma.InputJsonValue,
            rowsJson: rows as unknown as Prisma.InputJsonValue,
          },
        });
        created++;
      } catch (err) {
        // Another worker wrote it first: fine.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
    return created;
  }

  /** Emails statements not emailed yet (new ones, and failures from the last week). */
  async emailPending(): Promise<number> {
    const since = new Date(this.clock.now().getTime() - EMAIL_RETRY_DAYS * 86_400_000);
    const pending = await this.prisma.saversStatement.findMany({
      where: { emailedAt: null, createdAt: { gte: since } },
      orderBy: { id: 'asc' },
      take: 500,
    });
    let emailed = 0;
    for (const s of pending) {
      const totals = s.totalsJson as unknown as StatementTotals;
      const delivery = await this.notifier
        .statementReady(
          {
            organisationId: s.organisationId,
            statementId: s.publicId,
            period: s.period,
            currency: s.currency,
            netMinor: totals.netMinor,
            grossMinor: totals.grossMinor,
            feesMinor: totals.feesMinor,
            commissionMinor: totals.commissionMinor,
            refundsMinor: totals.refundsMinor,
            donatedBySavefulMinor: totals.donatedBySavefulMinor,
            donationRecipientName: totals.donationRecipientName,
            csv: this.csvOf(s),
            filename: this.filenameOf(s),
          },
          s.emailedTo,
        )
        .catch((err: Error) => {
          this.logger.warn(`Savers statement ${s.publicId} email failed: ${err.message}`);
          return { sentTo: [] as string[], complete: false };
        });
      if (delivery.sentTo.length || delivery.complete) {
        await this.prisma.saversStatement.updateMany({
          where: { id: s.id, emailedAt: null },
          data: {
            emailedTo: [...new Set([...s.emailedTo, ...delivery.sentTo])],
            ...(delivery.complete ? { emailedAt: this.clock.now() } : {}),
          },
        });
      }
      if (delivery.complete) emailed++;
    }
    return emailed;
  }

  // ─── business routes (CONTRACT B.11) ───────────────────────────────────────

  /** ORG_ADMIN, SUPER_ADMIN (head office) and the view-only ENTERPRISE_ADMIN; statements are organisation-wide. */
  private assertCanRead(caller: ProductCaller): void {
    if (!caller.isHeadOffice && !caller.viewOnly) throw new ForbiddenException('Only head office can see Savers statements.');
  }

  async list(caller: ProductCaller, q: { from?: string; to?: string; page?: number; pageSize?: number }) {
    this.assertCanRead(caller);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.SaversStatementWhereInput = {
      organisationId: caller.organisationId,
      ...(q.from || q.to ? { period: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.saversStatement.count({ where }),
      this.prisma.saversStatement.findMany({
        where,
        orderBy: [{ period: 'desc' }, { currency: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { publicId: true, period: true, currency: true, totalsJson: true },
      }),
    ]);
    return {
      rows: rows.map((r) => {
        const t = r.totalsJson as unknown as StatementTotals;
        return {
          id: r.publicId,
          period: r.period,
          currency: r.currency,
          grossMinor: t.grossMinor,
          feesMinor: t.feesMinor,
          commissionMinor: t.commissionMinor,
          refundsMinor: t.refundsMinor,
          netMinor: t.netMinor,
          donatedBySavefulMinor: t.donatedBySavefulMinor,
        };
      }),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async exportCsv(caller: ProductCaller, publicId: string): Promise<{ csv: string; filename: string }> {
    this.assertCanRead(caller);
    const s = await this.prisma.saversStatement.findUnique({ where: { publicId } });
    if (!s || s.organisationId !== caller.organisationId) throw new NotFoundException('Statement not found');
    return { csv: this.csvOf(s), filename: this.filenameOf(s) };
  }

  private filenameOf(s: { period: string; currency: string }): string {
    return csvFilename(`statement-${s.currency.toLowerCase()}`, s.period, s.period);
  }

  /** Every order row, then a TOTAL row equal to the statement totals. */
  private csvOf(s: { period: string; currency: string; timezone: string; totalsJson: Prisma.JsonValue; rowsJson: Prisma.JsonValue }): string {
    const t = s.totalsJson as unknown as StatementTotals;
    const rows = s.rowsJson as unknown as StatementRow[];
    const total: StatementRow = {
      orderId: '',
      reference: 'TOTAL',
      siteName: '',
      date: '',
      grossMinor: t.grossMinor,
      feeMinor: t.feesMinor,
      commissionMinor: t.commissionMinor,
      adjustmentsMinor: -t.refundsMinor,
      netMinor: t.netMinor,
      donationMinor: t.donatedBySavefulMinor,
      status: '',
    };
    return csvExport([...rows, total], COLUMNS, {
      statement: s.period,
      currency: s.currency,
      timezone: s.timezone,
      donationRecipient: t.donationRecipientName,
    });
  }
}

function toRow(r: PaymentRow): StatementRow {
  return {
    orderId: r.orderId,
    reference: r.reference,
    siteName: r.siteName,
    date: r.date.toISOString(),
    grossMinor: r.grossMinor,
    feeMinor: r.feeMinor,
    commissionMinor: r.commissionMinor,
    adjustmentsMinor: r.adjustmentsMinor,
    netMinor: r.netMinor,
    donationMinor: r.donationMinor,
    status: r.status,
  };
}

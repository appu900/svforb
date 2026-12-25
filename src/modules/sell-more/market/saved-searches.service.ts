import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma, SellMoreSavedSearch } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SaversClock } from '../../savers/savers-clock';
import { SellMoreAccessService, SellMoreCaller } from '../access/sell-more-access.service';
import { SellMoreTx } from '../common/sell-more-tx';
import { MINUTE_MS, SellMoreJobRegistry } from '../jobs/job-registry';
import { SellMoreNotices } from '../notices/notice.service';
import { SellMoreException, sellMoreError } from '../sell-more.errors';
import { readFilters } from './market-filters';
import { SavedSearchDto, UpdateSavedSearchDto } from './market.dto';
import { SellMoreMarketService } from './market.service';

const MAX_PER_USER = 20;
const DAY_MS = 86_400_000;
const BATCH = 200;

/** D10 saved searches, with an alert at most once a day each (R-SM-MKT-06). They belong to one person. */
@Injectable()
export class SellMoreSavedSearchesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: SellMoreAccessService,
    private readonly market: SellMoreMarketService,
    private readonly notices: SellMoreNotices,
    private readonly tx: SellMoreTx,
    private readonly jobs: SellMoreJobRegistry,
    private readonly clock: SaversClock,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: 'market.saved-search-alerts', everyMs: 60 * MINUTE_MS, run: () => this.sendAlerts() });
  }

  async list(caller: SellMoreCaller) {
    this.access.requireView(caller, 'BUYER');
    const rows = await this.prisma.sellMoreSavedSearch.findMany({ where: { userId: caller.userId, organisationId: caller.organisationId }, orderBy: { id: 'desc' } });
    return { rows: rows.map(view) };
  }

  async create(caller: SellMoreCaller, dto: SavedSearchDto, signedInSiteId: number | null) {
    this.access.requireView(caller, 'BUYER');
    const siteId = await this.site(caller, dto.siteId ?? signedInSiteId);
    const count = await this.prisma.sellMoreSavedSearch.count({ where: { userId: caller.userId, organisationId: caller.organisationId } });
    if (count >= MAX_PER_USER) throw sellMoreError('WRONG_STATUS', `You can save up to ${MAX_PER_USER} searches. Delete one first.`);
    return view(
      await this.prisma.sellMoreSavedSearch.create({
        data: { organisationId: caller.organisationId, userId: caller.userId, siteId, name: dto.name, filters: json(dto.filters), alert: dto.alert, lastAlertAt: this.clock.now() },
      }),
    );
  }

  async update(caller: SellMoreCaller, publicId: string, dto: UpdateSavedSearchDto) {
    const row = await this.own(caller, publicId);
    const siteId = dto.siteId === undefined ? undefined : await this.site(caller, dto.siteId);
    return view(
      await this.prisma.sellMoreSavedSearch.update({
        where: { id: row.id },
        data: {
          name: dto.name,
          siteId,
          alert: dto.alert,
          ...(dto.filters ? { filters: json(dto.filters) } : {}),
          // Alerts are about stock listed from now on, not everything that already matched.
          ...(dto.filters || (dto.alert && !row.alert) ? { lastAlertAt: this.clock.now() } : {}),
        },
      }),
    );
  }

  async remove(caller: SellMoreCaller, publicId: string): Promise<void> {
    const row = await this.own(caller, publicId);
    await this.prisma.sellMoreSavedSearch.deleteMany({ where: { id: row.id } });
  }

  async sendAlerts(): Promise<void> {
    const now = this.clock.now();
    for (let after = 0; ; ) {
      const rows = await this.prisma.sellMoreSavedSearch.findMany({ where: { alert: true, id: { gt: after }, OR: [{ lastAlertAt: null }, { lastAlertAt: { lte: new Date(now.getTime() - DAY_MS) } }] }, orderBy: { id: 'asc' }, take: BATCH });
      await this.jobs.each('Sell More saved-search alert', rows, (r) => this.alert(r, now));
      if (rows.length < BATCH) return;
      after = rows[rows.length - 1].id;
    }
  }

  private async alert(row: SellMoreSavedSearch, now: Date): Promise<void> {
    const site = await this.prisma.site.findFirst({ where: { id: row.siteId, organisationId: row.organisationId, isActive: true } });
    if (!site) return;
    let found: { count: number; first: string | null };
    try {
      found = await this.market.newSince(await this.market.shopperAt(row.organisationId, site), readFilters(row.filters as Record<string, unknown>), row.lastAlertAt ?? row.createdAt);
    } catch (err) {
      // Not approved any more, or the market closed: no alert.
      if (err instanceof SellMoreException) return;
      throw err;
    }
    const { count, first } = found;
    if (!first) return;
    await this.tx.run(async (tx) => {
      const claimed = await tx.sellMoreSavedSearch.updateMany({ where: { id: row.id, alert: true, lastAlertAt: row.lastAlertAt }, data: { lastAlertAt: now } });
      if (!claimed.count) return;
      await this.notices.add(tx, {
        type: 'SELL_MORE_SAVED_SEARCH',
        organisationId: row.organisationId,
        siteId: row.siteId,
        userId: row.userId,
        dedupeKey: `search:${row.publicId}:${now.toISOString()}`,
        data: { searchId: row.publicId, name: row.name, count, listingId: first },
      });
    });
  }

  private async own(caller: SellMoreCaller, publicId: string): Promise<SellMoreSavedSearch> {
    this.access.requireView(caller, 'BUYER');
    const row = await this.prisma.sellMoreSavedSearch.findFirst({ where: { publicId, userId: caller.userId, organisationId: caller.organisationId } });
    if (!row) throw sellMoreError('NOT_FOUND');
    return row;
  }

  private async site(caller: SellMoreCaller, siteId: number | null): Promise<number> {
    if (siteId !== null) return (await this.access.requireSite(caller, siteId)).id;
    const first = await this.prisma.site.findFirst({ where: { organisationId: caller.organisationId, isActive: true, ...(caller.reach ? { id: { in: caller.reach } } : {}) }, orderBy: { id: 'asc' }, select: { id: true } });
    if (!first) throw sellMoreError('NOT_FOUND');
    return first.id;
  }
}

const json = (filters: Record<string, unknown>) => readFilters(filters) as unknown as Prisma.InputJsonObject;

function view(r: SellMoreSavedSearch) {
  return { id: r.publicId, name: r.name, siteId: r.siteId, filters: readFilters(r.filters as Record<string, unknown>), alert: r.alert, lastAlertAt: r.lastAlertAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() };
}

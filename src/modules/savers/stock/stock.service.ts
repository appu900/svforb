import { HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Pathway, Prisma, StockAllocation, StockAllocationStatus, StockMovementType } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { forbiddenSite, insufficientStock, invalidQuantity } from '../savers.errors';

/** What holds the stock, e.g. `{ type: 'SAVERS_LISTING', id: 'ck…' }`. */
export interface StockSource {
  type: string;
  id: string;
}

export interface AllocateInput {
  productId: number;
  siteId: number;
  pathway: Pathway;
  units: number;
  source: StockSource;
  actorUserId?: number | null;
}

export interface StockChangeOptions {
  /** Defaults to everything still committed on the allocation. */
  units?: number;
  actorUserId?: number | null;
  /** Movement reference; defaults to the allocation's source. */
  ref?: StockSource;
}

export interface ConsumeOptions extends StockChangeOptions {
  /** consume: defaults to DONATED for CONNECT/MFC, SOLD otherwise. release: defaults to WITHDRAWN (S11 relist: RELISTED). */
  movementType?: StockMovementType;
}

/** B04C stock panel (CONTRACT B.2 `stock`). Untracked stock: onHandUnits, notListed and onHandKg are null. */
export interface StockSummary {
  siteId: number;
  onHandUnits: number | null;
  listedSavers: number;
  listedSellMore: number;
  offeredConnect: number;
  notListed: number | null;
  onHandKg: number | null;
}

type Tx = Prisma.TransactionClient;

/**
 * One stock balance across modules (foundation #3, R-PRD-03). Used by listings (S5), checkout (S7), Connect
 * handoff (S11) and Sell More later.
 *
 * Tracking is optional: with no StockBalance row for (product, site) allocations are recorded but never limited.
 * With a row, uncommitted stock = onHandUnits − Σ ACTIVE allocation units, and allocate() refuses more.
 *
 * Concurrency (R-INV-03 style): every write runs in one transaction that locks the StockBalance row first and then
 * the allocation row (`SELECT … FOR UPDATE`, always in that order), so parallel callers queue instead of
 * overselling. Every change writes a StockMovement (R-INV-06). Pass `tx` to join a caller's transaction.
 */
@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  async allocate(input: AllocateInput, tx?: Tx): Promise<StockAllocation> {
    assertUnits(input.units);
    return this.inTx(tx, async (db) => {
      await this.assertProductAtSite(db, input.productId, input.siteId);
      const balance = await lockBalance(db, input.productId, input.siteId);
      if (balance) {
        const committed = await committedUnits(db, input.productId, input.siteId);
        const available = balance.onHandUnits - committed;
        if (input.units > available) throw insufficientStock({ available, requested: input.units });
      }
      const allocation = await db.stockAllocation.create({
        data: {
          productId: input.productId,
          siteId: input.siteId,
          pathway: input.pathway,
          sourceType: input.source.type,
          sourceId: input.source.id,
          allocatedUnits: input.units,
          units: input.units,
        },
      });
      await db.stockMovement.create({
        data: {
          productId: input.productId,
          siteId: input.siteId,
          type: StockMovementType.LISTED,
          pathway: input.pathway,
          units: input.units,
          refType: input.source.type,
          refId: input.source.id,
          actorUserId: input.actorUserId ?? null,
        },
      });
      return allocation;
    });
  }

  /** Units go back to "not listed"; stock on hand is unchanged. */
  release(allocationId: number, options: ConsumeOptions = {}, tx?: Tx): Promise<StockAllocation> {
    return this.change(allocationId, 'release', options, tx);
  }

  /** Units leave stock (sold, donated): the allocation and stock on hand both go down. */
  consume(allocationId: number, options: ConsumeOptions = {}, tx?: Tx): Promise<StockAllocation> {
    return this.change(allocationId, 'consume', options, tx);
  }

  /**
   * Units sold from one source (a Savers listing) left the shelf, e.g. at collection: consumes up to `units` from the
   * source's ACTIVE allocations (oldest first; StockMovement SOLD, stock on hand down when tracked). Never throws for
   * a shortfall: the caller's work (a collection) must not fail on stock bookkeeping, so it returns how many units
   * were consumed and the caller logs any difference.
   */
  async consumeFromSource(source: StockSource, units: number, options: StockChangeOptions, tx: Tx): Promise<number> {
    if (!Number.isInteger(units) || units < 1) return 0;
    const allocations = await tx.stockAllocation.findMany({
      where: { sourceType: source.type, sourceId: source.id, status: StockAllocationStatus.ACTIVE },
      orderBy: { id: 'asc' },
      select: { id: true, units: true },
    });
    let left = units;
    for (const a of allocations) {
      if (left === 0) break;
      const n = Math.min(left, a.units);
      if (n < 1) continue;
      try {
        await this.consume(a.id, { ...options, units: n, movementType: StockMovementType.SOLD }, tx);
        left -= n;
      } catch (err) {
        // A concurrent change took units from this allocation first (checked in JS after the row lock, so the
        // transaction is still usable): skip it.
        if (!(err instanceof HttpException)) throw err;
      }
    }
    return units - left;
  }

  /**
   * Starts or corrects stock tracking for (product, site): sets onHandUnits, writing an ADJUSTED movement with the
   * difference. Never below what is already committed (SAVERS_INVALID_QUANTITY).
   */
  async setOnHand(
    productId: number,
    siteId: number,
    onHandUnits: number,
    ref: StockSource,
    actorUserId: number | null = null,
    tx?: Tx,
  ): Promise<StockSummary> {
    if (!Number.isInteger(onHandUnits) || onHandUnits < 0) {
      throw invalidQuantity('Stock on hand must be a whole number of 0 or more.');
    }
    await this.inTx(tx, async (db) => {
      await this.assertProductAtSite(db, productId, siteId);
      // Creates the row if missing (no-op update), then locks it, so concurrent setters and allocators queue.
      await db.stockBalance.upsert({
        where: { productId_siteId: { productId, siteId } },
        create: { productId, siteId, onHandUnits: 0 },
        update: {},
      });
      const balance = await lockBalance(db, productId, siteId);
      const previous = balance?.onHandUnits ?? 0;
      const committed = await committedUnits(db, productId, siteId);
      if (onHandUnits < committed) {
        throw invalidQuantity('Stock on hand cannot be less than the units already listed or offered.', {
          committed,
        });
      }
      await db.stockBalance.update({ where: { productId_siteId: { productId, siteId } }, data: { onHandUnits } });
      if (onHandUnits !== previous) {
        await db.stockMovement.create({
          data: {
            productId,
            siteId,
            type: StockMovementType.ADJUSTED,
            units: onHandUnits - previous,
            refType: ref.type,
            refId: ref.id,
            actorUserId,
          },
        });
      }
    });
    return this.summary(productId, siteId, tx);
  }

  /** Stock not listed or offered anywhere; null when this product isn't tracked at the site (so nothing limits it). */
  async freeIfTracked(productId: number, siteId: number, db: Tx | PrismaService = this.prisma): Promise<number | null> {
    const balance = await db.stockBalance.findUnique({ where: { productId_siteId: { productId, siteId } } });
    return balance ? balance.onHandUnits - (await committedUnits(db, productId, siteId)) : null;
  }

  /** Releases up to `units` of what one source (a listing) still holds, oldest first. Returns how many were released. */
  async releaseFromSource(source: StockSource, units: number, options: Pick<ConsumeOptions, 'actorUserId' | 'movementType'>, tx: Tx): Promise<number> {
    const allocations = await tx.stockAllocation.findMany({ where: { sourceType: source.type, sourceId: source.id, status: StockAllocationStatus.ACTIVE }, orderBy: { id: 'asc' }, select: { id: true, units: true } });
    let left = units;
    for (const a of allocations) {
      const n = Math.min(left, a.units);
      if (n < 1) continue;
      await this.release(a.id, { ...options, units: n }, tx);
      left -= n;
    }
    return units - left;
  }

  /** Locks the balance row, if there is one. Call it before locking a stock lot (Sell More lock order R-SM-INV-08). */
  async lock(productId: number, siteId: number, tx: Tx): Promise<void> {
    await lockBalance(tx, productId, siteId);
  }

  /**
   * Stock that arrived or left outside a sale (a Sell More lot added, corrected, or thrown away). Changes the balance only
   * when one exists: creating a row here would suddenly limit Savers listings that have no tracked stock (R-SM-INV-07).
   */
  async adjustIfTracked(productId: number, siteId: number, delta: number, ref: StockSource, actorUserId: number | null, tx: Tx): Promise<void> {
    if (delta === 0) return;
    const balance = await lockBalance(tx, productId, siteId);
    if (!balance) return;
    const onHandUnits = balance.onHandUnits + delta;
    const committed = await committedUnits(tx, productId, siteId);
    if (onHandUnits < committed) throw invalidQuantity('Stock on hand cannot be less than the units already listed or offered.', { committed });
    await tx.stockBalance.update({ where: { productId_siteId: { productId, siteId } }, data: { onHandUnits } });
    await tx.stockMovement.create({ data: { productId, siteId, type: StockMovementType.ADJUSTED, units: delta, refType: ref.type, refId: ref.id, actorUserId } });
  }

  /** B04C panel for one product at one site. */
  async summary(productId: number, siteId: number, tx?: Tx): Promise<StockSummary> {
    const db = tx ?? this.prisma;
    // One after another: `db` may be a transaction client (never Promise.all on one).
    const balance = await db.stockBalance.findUnique({ where: { productId_siteId: { productId, siteId } }, select: { onHandUnits: true } });
    const groups = await db.stockAllocation.groupBy({
      by: ['pathway'],
      where: { productId, siteId, status: StockAllocationStatus.ACTIVE },
      _sum: { units: true },
    });
    const product = await db.product.findUnique({ where: { id: productId }, select: { netWeightKg: true } });
    const byPathway = new Map<Pathway, number>(groups.map((g) => [g.pathway, g._sum.units ?? 0]));
    // No tracked balance: what is still in Sell More stock lots, plus what is listed elsewhere, is the stock (R-SM-INV-07).
    const lots = balance ? null : await db.stockLot.aggregate({ where: { productId, siteId }, _count: { _all: true }, _sum: { totalUnits: true, soldUnits: true, movedOutUnits: true } });
    const inLots = lots && lots._count._all > 0 ? (lots._sum.totalUnits ?? 0) - (lots._sum.soldUnits ?? 0) - (lots._sum.movedOutUnits ?? 0) : null;
    const elsewhere = [Pathway.SAVERS, Pathway.CONNECT, Pathway.MFC].reduce((sum, p) => sum + (byPathway.get(p) ?? 0), 0);
    const onHand = balance?.onHandUnits ?? (inLots === null ? null : inLots + elsewhere);
    return buildSummary(siteId, onHand, byPathway, product?.netWeightKg ?? null);
  }

  private async change(
    allocationId: number,
    kind: 'release' | 'consume',
    options: ConsumeOptions,
    tx?: Tx,
  ): Promise<StockAllocation> {
    if (options.units !== undefined) assertUnits(options.units);
    return this.inTx(tx, async (db) => {
      const found = await db.stockAllocation.findUnique({
        where: { id: allocationId },
        select: { productId: true, siteId: true },
      });
      if (!found) throw new NotFoundException('Stock allocation not found');
      // Lock order: balance, then allocation (same as allocate), so no deadlock between the two paths.
      const balance = await lockBalance(db, found.productId, found.siteId);
      const rows = await db.$queryRaw<StockAllocation[]>`
        SELECT * FROM "stock_allocations" WHERE "id" = ${allocationId} FOR UPDATE`;
      const allocation = rows[0];
      const units = options.units ?? allocation.units;
      if (allocation.status !== StockAllocationStatus.ACTIVE || units > allocation.units || units < 1) {
        throw invalidQuantity('More units than are still listed on this allocation.', {
          committed: allocation.units,
          requested: units,
        });
      }

      const remaining = allocation.units - units;
      const consumedUnits = allocation.consumedUnits + (kind === 'consume' ? units : 0);
      const releasedUnits = allocation.releasedUnits + (kind === 'release' ? units : 0);
      const status =
        remaining > 0
          ? StockAllocationStatus.ACTIVE
          : consumedUnits > 0
            ? StockAllocationStatus.CONSUMED
            : StockAllocationStatus.RELEASED;
      const updated = await db.stockAllocation.update({
        where: { id: allocationId },
        data: { units: remaining, consumedUnits, releasedUnits, status },
      });

      if (kind === 'consume' && balance) {
        // onHand ≥ committed always holds (allocate and setOnHand check it), so this never goes negative.
        await db.stockBalance.update({
          where: { productId_siteId: { productId: found.productId, siteId: found.siteId } },
          data: { onHandUnits: { decrement: units } },
        });
      }

      const type =
        kind === 'release'
          ? (options.movementType ?? StockMovementType.WITHDRAWN)
          : (options.movementType ??
            (allocation.pathway === Pathway.CONNECT || allocation.pathway === Pathway.MFC
              ? StockMovementType.DONATED
              : StockMovementType.SOLD));
      await db.stockMovement.create({
        data: {
          productId: found.productId,
          siteId: found.siteId,
          type,
          pathway: allocation.pathway,
          units: -units,
          refType: options.ref?.type ?? allocation.sourceType,
          refId: options.ref?.id ?? allocation.sourceId,
          actorUserId: options.actorUserId ?? null,
        },
      });
      return updated;
    });
  }

  /** The product exists, is not archived, and is usable at the site (ORG product of the site's org, or this site). */
  private async assertProductAtSite(db: Tx, productId: number, siteId: number): Promise<void> {
    const product = await db.product.findUnique({
      where: { id: productId },
      select: { organisationId: true, siteId: true, archivedAt: true },
    });
    const site = await db.site.findUnique({ where: { id: siteId }, select: { organisationId: true } });
    if (!product || product.archivedAt) throw new NotFoundException('Product not found');
    if (!site || site.organisationId !== product.organisationId || (product.siteId !== null && product.siteId !== siteId)) {
      throw forbiddenSite({ siteId });
    }
  }

  private inTx<T>(tx: Tx | undefined, fn: (db: Tx) => Promise<T>): Promise<T> {
    return tx ? fn(tx) : this.prisma.$transaction(fn);
  }
}

async function lockBalance(db: Tx, productId: number, siteId: number): Promise<{ onHandUnits: number } | null> {
  const rows = await db.$queryRaw<{ onHandUnits: number }[]>`
    SELECT "onHandUnits" FROM "stock_balances" WHERE "productId" = ${productId} AND "siteId" = ${siteId} FOR UPDATE`;
  return rows[0] ?? null;
}

async function committedUnits(db: Tx, productId: number, siteId: number): Promise<number> {
  const agg = await db.stockAllocation.aggregate({
    where: { productId, siteId, status: StockAllocationStatus.ACTIVE },
    _sum: { units: true },
  });
  return agg._sum.units ?? 0;
}

function assertUnits(units: number): void {
  if (!Number.isInteger(units) || units < 1) throw invalidQuantity('Units must be a whole number of 1 or more.');
}

/** Pure B04C maths: not listed = on hand − everything committed to any pathway (never below 0). */
export function buildSummary(
  siteId: number,
  onHandUnits: number | null,
  byPathway: ReadonlyMap<Pathway, number>,
  netWeightKg: Prisma.Decimal | null,
): StockSummary {
  const of = (p: Pathway) => byPathway.get(p) ?? 0;
  const committed = of(Pathway.SAVERS) + of(Pathway.SELL_MORE) + of(Pathway.CONNECT) + of(Pathway.MFC);
  const onHandKg =
    onHandUnits === null || netWeightKg === null
      ? null
      : Number(new Prisma.Decimal(netWeightKg).mul(onHandUnits).toDecimalPlaces(3).toString());
  return {
    siteId,
    onHandUnits,
    listedSavers: of(Pathway.SAVERS),
    listedSellMore: of(Pathway.SELL_MORE),
    offeredConnect: of(Pathway.CONNECT),
    notListed: onHandUnits === null ? null : Math.max(0, onHandUnits - committed),
    onHandKg,
  };
}

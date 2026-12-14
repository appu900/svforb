import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AdminTaskType,
  BusinessCharge,
  BusinessChargeCollection,
  BusinessChargeCollectionStatus,
  BusinessChargeRecoveryMethod,
  BusinessChargeStatus,
  Payout,
  Prisma,
  SaversOrder,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { PAYMENT_PROVIDER, PaymentProvider, SavedMethodChargeInfo } from '../../payments/payment-provider.interface';
import { SaversClock } from '../savers-clock';
import { BUSINESS_CHARGE_NET_DAYS, LEDGER_TYPE } from './payouts.constants';

type Tx = Prisma.TransactionClient;

export interface ChargeTake {
  charge: BusinessCharge;
  amountMinor: number;
}

const FAILED_STATUSES = new Set(['requires_payment_method', 'requires_action', 'canceled', 'requires_confirmation']);
const COLLECT_BATCH = 100;

/**
 * Business charges (SPEC §8.5 R-PAY-04, S9b): the fee share of refunds the business caused, and what a refund should
 * have taken back from a transfer that no longer held it.
 *  - {@link takeFromPayout}: open charges come off the business's next payouts, oldest first, never below 0; a charge
 *    larger than the payout carries over (`recoveredMinor`), each part recorded (`business_charge_recoveries`, ledger
 *    BUSINESS_CHARGE_NETTED).
 *  - {@link collectOverdue} (hourly): charges still open 30 days after they were made are charged together to the
 *    organisation's saved payment method, once per organisation, currency and UTC day. A refused charge frees them for
 *    netting again, opens an admin task and alerts `SAVERS_BUSINESS_CHARGE_FAILED`; the next day tries again.
 */
@Injectable()
export class BusinessChargesService {
  private readonly logger = new Logger(BusinessChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SaversClock,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** Inside the payout transaction: locks the organisation's open charges and picks up to `maxMinor` of them. */
  async takeFromPayout(tx: Tx, organisationId: number, currency: string, maxMinor: number): Promise<ChargeTake[]> {
    if (maxMinor <= 0) return [];
    // Oldest first; locked in that order, so two payouts of the organisation never take the same money.
    const rows = await tx.$queryRaw<{ id: number }[]>`
      SELECT "id" FROM "business_charges"
      WHERE "organisationId" = ${organisationId} AND "status" = 'OPEN' AND "currency" = ${currency} AND "collectionId" IS NULL
      ORDER BY "createdAt", "id"
      FOR UPDATE`;
    const takes: ChargeTake[] = [];
    let left = maxMinor;
    for (const { id } of rows) {
      if (left === 0) break;
      const charge = await tx.businessCharge.findUniqueOrThrow({ where: { id } });
      const take = Math.min(left, charge.amountMinor - charge.recoveredMinor);
      if (take <= 0) continue;
      takes.push({ charge, amountMinor: take });
      left -= take;
    }
    return takes;
  }

  /** Records what {@link takeFromPayout} picked, once the PAYOUT row exists. */
  async recordNetting(tx: Tx, takes: ChargeTake[], payout: Payout, order: SaversOrder): Promise<void> {
    for (const { charge, amountMinor } of takes) {
      const recovered = charge.recoveredMinor + amountMinor;
      await tx.businessCharge.update({
        where: { id: charge.id },
        data: {
          recoveredMinor: recovered,
          settledByPayoutId: payout.id,
          ...(recovered >= charge.amountMinor ? { status: BusinessChargeStatus.NETTED } : {}),
        },
      });
      await tx.businessChargeRecovery.create({
        data: { chargeId: charge.id, method: BusinessChargeRecoveryMethod.NETTED, amountMinor, payoutId: payout.id },
      });
      await tx.ledgerEntry.create({
        data: {
          orderId: order.id,
          organisationId: order.organisationId,
          type: LEDGER_TYPE.BUSINESS_CHARGE_NETTED,
          amountMinor,
          currency: order.currency,
          providerRef: `business-charge:${charge.id}`,
          createdAt: this.clock.now(),
        },
      });
    }
  }

  /** Hourly job. Never throws: each organisation is tried on its own. */
  async collectOverdue(): Promise<void> {
    // 1. Collections not settled yet: never sent (provider unreachable) or still processing (direct debit).
    const pending = await this.prisma.businessChargeCollection.findMany({
      where: { status: BusinessChargeCollectionStatus.PENDING },
      orderBy: { id: 'asc' },
      take: COLLECT_BATCH,
    });
    for (const collection of pending) await this.safely(collection.organisationId, () => this.send(collection));

    // 2. Charges open for 30 days, per organisation and currency.
    const cutoff = new Date(this.clock.now().getTime() - BUSINESS_CHARGE_NET_DAYS * 24 * 60 * 60_000);
    const groups = await this.prisma.businessCharge.groupBy({
      by: ['organisationId', 'currency'],
      where: { status: BusinessChargeStatus.OPEN, collectionId: null, createdAt: { lte: cutoff } },
      orderBy: [{ organisationId: 'asc' }, { currency: 'asc' }],
      take: COLLECT_BATCH,
    });
    for (const g of groups) {
      await this.safely(g.organisationId, async () => {
        const collection = await this.open(g.organisationId, g.currency, cutoff);
        if (collection) await this.send(collection);
      });
    }
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async safely(organisationId: number, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.logger.warn(`Business charges of organisation ${organisationId} not collected yet: ${(err as Error).message}`);
    }
  }

  /** Links the overdue charges to a new collection (one per organisation, currency and UTC day). */
  private async open(organisationId: number, currency: string, cutoff: Date): Promise<BusinessChargeCollection | null> {
    const day = this.clock.now().toISOString().slice(0, 10);
    const idempotencyKey = `business-charges:${organisationId}:${currency}:${day}`;
    return this.prisma.$transaction(async (tx) => {
      if (await tx.businessChargeCollection.findUnique({ where: { idempotencyKey } })) return null; // tried today
      const rows = await tx.$queryRaw<{ id: number }[]>`
        SELECT "id" FROM "business_charges"
        WHERE "organisationId" = ${organisationId} AND "status" = 'OPEN' AND "currency" = ${currency}
          AND "collectionId" IS NULL AND "createdAt" <= ${cutoff}
        ORDER BY "createdAt", "id"
        FOR UPDATE`;
      if (rows.length === 0) return null;
      const charges = await tx.businessCharge.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
      const amountMinor = charges.reduce((sum, c) => sum + c.amountMinor - c.recoveredMinor, 0);
      if (amountMinor <= 0) return null;
      const collection = await tx.businessChargeCollection.create({ data: { organisationId, amountMinor, currency, idempotencyKey } });
      await tx.businessCharge.updateMany({ where: { id: { in: charges.map((c) => c.id) } }, data: { collectionId: collection.id } });
      return collection;
    });
  }

  /** Asks the provider (same key every time) or re-reads it, then applies the answer. */
  private async send(collection: BusinessChargeCollection): Promise<void> {
    let info: SavedMethodChargeInfo;
    if (collection.providerPaymentId) {
      info = await this.provider.getSavedMethodCharge(collection.providerPaymentId);
    } else {
      const method = await this.prisma.businessPaymentMethod.findUnique({ where: { organisationId: collection.organisationId } });
      if (!method?.providerPaymentMethodId) {
        await this.fail(collection, 'NO_PAYMENT_METHOD');
        return;
      }
      info = await this.provider.chargeSavedMethod({
        customerId: method.providerCustomerId,
        paymentMethodId: method.providerPaymentMethodId,
        amountMinor: collection.amountMinor,
        currency: collection.currency,
        organisationId: collection.organisationId,
        collectionId: collection.id,
        idempotencyKey: collection.idempotencyKey,
      });
      if (info.id) {
        await this.prisma.businessChargeCollection.updateMany({ where: { id: collection.id, providerPaymentId: null }, data: { providerPaymentId: info.id } });
      }
    }
    if (info.status === 'succeeded') await this.succeed(collection, info.id);
    else if (FAILED_STATUSES.has(info.status)) await this.fail(collection, info.failureReason ?? info.status);
    // processing: settled by a later run
  }

  private async succeed(collection: BusinessChargeCollection, paymentId: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.businessChargeCollection.updateMany({
        where: { id: collection.id, status: BusinessChargeCollectionStatus.PENDING },
        data: { status: BusinessChargeCollectionStatus.SUCCEEDED },
      });
      if (moved.count === 0) return;
      const charges = await tx.businessCharge.findMany({ where: { collectionId: collection.id } });
      for (const charge of charges) {
        const amountMinor = charge.amountMinor - charge.recoveredMinor;
        await tx.businessCharge.update({
          where: { id: charge.id },
          data: { recoveredMinor: charge.amountMinor, status: BusinessChargeStatus.CHARGED },
        });
        if (amountMinor > 0) {
          await tx.businessChargeRecovery.create({
            data: { chargeId: charge.id, method: BusinessChargeRecoveryMethod.CHARGED, amountMinor, collectionId: collection.id },
          });
        }
      }
      await tx.ledgerEntry.create({
        data: {
          organisationId: collection.organisationId,
          type: LEDGER_TYPE.BUSINESS_CHARGE_COLLECTED,
          amountMinor: collection.amountMinor,
          currency: collection.currency,
          providerRef: paymentId,
          createdAt: this.clock.now(),
        },
      });
    });
    this.logger.log(JSON.stringify({ msg: 'savers business charges collected', organisationId: collection.organisationId, amountMinor: collection.amountMinor }));
  }

  private async fail(collection: BusinessChargeCollection, reason: string): Promise<void> {
    const failed = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.businessChargeCollection.updateMany({
        where: { id: collection.id, status: BusinessChargeCollectionStatus.PENDING },
        data: { status: BusinessChargeCollectionStatus.FAILED, failureReason: reason },
      });
      if (moved.count === 0) return false;
      // Free for netting again; tomorrow's run tries the card again.
      await tx.businessCharge.updateMany({ where: { collectionId: collection.id }, data: { collectionId: null } });
      await openAdminTask(tx, AdminTaskType.BUSINESS_CHARGE_FAILED, `org:${collection.organisationId}`, collection.organisationId, null, {
        collectionId: collection.id,
        amountMinor: collection.amountMinor,
        currency: collection.currency,
        reason,
        at: this.clock.now().toISOString(),
      });
      return true;
    });
    if (failed) {
      this.logger.error(
        JSON.stringify({ alert: 'SAVERS_BUSINESS_CHARGE_FAILED', msg: 'savers business charge failed', organisationId: collection.organisationId, amountMinor: collection.amountMinor, reason }),
      );
    }
  }
}

/** One OPEN task per (type, ref): a repeat refreshes its details (partial unique index `admin_tasks_open_key`). */
export async function openAdminTask(
  tx: Tx,
  type: AdminTaskType,
  ref: string,
  organisationId: number | null,
  orderId: number | null,
  details: Record<string, unknown>,
): Promise<void> {
  const json = JSON.stringify(details);
  await tx.$executeRaw`
    INSERT INTO "admin_tasks" ("type", "status", "ref", "organisationId", "orderId", "details", "createdAt", "updatedAt")
    VALUES (${type}::"AdminTaskType", 'OPEN', ${ref}, ${organisationId}, ${orderId}, ${json}::jsonb, now(), now())
    ON CONFLICT ("type", "ref") WHERE "status" = 'OPEN'
    DO UPDATE SET "details" = EXCLUDED."details", "updatedAt" = now()`;
}

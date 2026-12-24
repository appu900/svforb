import { Inject, Injectable, Logger } from '@nestjs/common';
import { PayoutAccount, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SaversClock } from '../savers/savers-clock';
import { SAVERS_BUSINESS_NOTIFIER, SaversBusinessNotifier } from '../savers/notifications/savers-business-notifier';
import { PaymentEventsHub } from './webhooks/payment-events.hub';
import { ConnectedAccountState, PAYMENT_PROVIDER, PaymentProvider, isPayoutReady } from './payment-provider.interface';

/** Shortest time between two provider reads of one account that is still being verified. */
export const PROVIDER_RECHECK_MS = 5_000;

/**
 * Connected payout accounts (SPEC §4 step 2, R-ACT-04). The provider is the source of truth: webhooks only say
 * "this account changed", and we re-read it, so out-of-order or duplicate events cannot leave stale flags.
 */
@Injectable()
export class PayoutAccountsService {
  private readonly logger = new Logger(PayoutAccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(SAVERS_BUSINESS_NOTIFIER) private readonly notifier: SaversBusinessNotifier,
    private readonly clock: SaversClock,
    private readonly hub: PaymentEventsHub,
  ) {}

  get(organisationId: number): Promise<PayoutAccount | null> {
    return this.prisma.payoutAccount.findUnique({ where: { organisationId } });
  }

  /**
   * The organisation's account, re-read from the provider while it is not ready yet. The setup page (B00) uses this,
   * so verification always moves on even when an `account.updated` webhook is late, lost or not configured. At most one
   * read every PROVIDER_RECHECK_MS per account; if the provider cannot be reached the stored state is returned.
   */
  async current(organisationId: number): Promise<PayoutAccount | null> {
    const account = await this.get(organisationId);
    if (!account || payoutAccountReady(account)) return account;
    if (this.clock.now().getTime() - account.updatedAt.getTime() < PROVIDER_RECHECK_MS) return account;
    try {
      return (await this.refresh(account.providerAccountId)) ?? account;
    } catch (err) {
      this.logger.warn(`Could not re-read payout account of organisation ${organisationId}: ${(err as Error).message}`);
      return account;
    }
  }

  /** The organisation's account, creating it at the provider on first use (one per organisation). */
  async ensure(organisationId: number, country: string, email: string | null): Promise<PayoutAccount> {
    const existing = await this.get(organisationId);
    if (existing) return existing;

    const state = await this.provider.createConnectedAccount({
      organisationId,
      country,
      email,
      // Same key for every attempt: two taps (or two admins) can never create two accounts at the provider.
      idempotencyKey: `savers-payout-account:${organisationId}`,
    });
    try {
      return await this.prisma.payoutAccount.create({
        data: { organisationId, provider: this.provider.key, providerAccountId: state.accountId, country, ...flags(state) },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return (await this.get(organisationId)) as PayoutAccount;
      }
      throw err;
    }
  }

  /**
   * Re-reads an account after `account.updated`. Losing payouts after they were enabled stamps payoutsLostAt and
   * notifies the admins (SAVERS_VERIFICATION_CHANGED); new listings check readiness (S5). Unknown accounts are ignored.
   */
  async refresh(providerAccountId: string): Promise<PayoutAccount | null> {
    const account = await this.prisma.payoutAccount.findUnique({ where: { providerAccountId } });
    if (!account) {
      this.logger.log(`account.updated for unknown account ${providerAccountId}: ignored`);
      return null;
    }
    const state = await this.provider.getConnectedAccount(providerAccountId);
    const lost = account.payoutsEnabled && !state.payoutsEnabled;
    const updated = await this.prisma.payoutAccount.update({
      where: { id: account.id },
      data: {
        ...flags(state),
        payoutsLostAt: state.payoutsEnabled ? null : lost ? this.clock.now() : account.payoutsLostAt,
      },
    });
    if (lost) await this.notifier.verificationChanged(account.organisationId);
    if (!payoutAccountReady(account) && payoutAccountReady(updated)) await this.hub.payoutAccountReady(account.organisationId);
    return updated;
  }
}

/** True when the account can receive payouts now (charges + payouts enabled, nothing due). */
export function payoutAccountReady(account: PayoutAccount | null): boolean {
  return Boolean(account) && isPayoutReady({ ...(account as PayoutAccount), requirementsDue: requirementsOf(account) });
}

export function requirementsOf(account: PayoutAccount | null): string[] {
  const due = account?.requirementsDue;
  return Array.isArray(due) ? due.filter((d): d is string => typeof d === 'string') : [];
}

function flags(state: ConnectedAccountState) {
  return {
    chargesEnabled: state.chargesEnabled,
    payoutsEnabled: state.payoutsEnabled,
    detailsSubmitted: state.detailsSubmitted,
    requirementsDue: state.requirementsDue as unknown as Prisma.InputJsonValue,
  };
}

import { BadRequestException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AbnStatus, AuditArea, MarketStatus, ModuleKey, Prisma, SaversActivationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { FeeService } from '../../marketplace-core/fees/fee.service';
import { MarketSettingsService } from '../../marketplace-core/markets/market-settings.service';
import { ModuleAccessService } from '../../marketplace-core/modules/module-access.service';
import { ModuleSwitchActor } from '../../marketplace-core/modules/module-switch.service';
import { allocate } from '../../marketplace-core/money/allocation';
import { isValidAbn, normaliseAbn } from '../../marketplace-core/verification/abn';
import { FoodRegistration, VerificationService } from '../../marketplace-core/verification/verification.service';
import { PayoutAccountsService, payoutAccountReady, requirementsOf } from '../../payments/payout-accounts.service';
import { PAYMENT_PROVIDER, PaymentProvider } from '../../payments/payment-provider.interface';
import { ProductCaller } from '../products/product-access';
import { ProductsService } from '../products/products.service';
import { SaversClock } from '../savers-clock';
import { forbiddenSite, marketNotLive, moduleOff, notActivated, payoutNotReady, termsRequired, viewOnly } from '../savers.errors';
import {
  ACTIVATION_EXAMPLE,
  SAVERS_TERMS_VERSION,
  STATE_REQUIRES_FOOD_REGISTRATION,
} from './activation.constants';
import { assertValidTimezone } from '../../connections/connection.schedule';
import { PayoutLinkTarget, SaversActivateDto, SaversFoodSafetyDto, SaversSiteDetailsDto } from './activation.dto';
import { siteState } from './au-state';

export type StepState = 'DONE' | 'VERIFY' | 'TODO';

/** CONTRACT B.1 `GET /savers/activation` (plus the S4 additive `acceptedTermsVersion` and `selected[].missing`). */
export interface ActivationView {
  status: SaversActivationStatus;
  market: {
    code: string;
    currency: string;
    commissionBps: number;
    donationEnabled: boolean;
    donationShareBps: number;
    donationRecipientName: string | null;
  };
  /** SG1: the whole $10.00 split of B00; `businessGetsMinor + donationMinor + savefulKeepsMinor + feeMinor = saleMinor` */
  example: {
    saleMinor: number;
    feeMinor: number;
    netMinor: number;
    businessGetsMinor: number;
    savefulShareMinor: number;
    donationMinor: number;
    savefulKeepsMinor: number;
  };
  steps: {
    businessDetails: { state: StepState; missing: string[] };
    payoutAccount: { state: StepState; requirementsDue: string[] };
    foodSafety: { state: StepState; statesRequiringRegistration: string[] };
    sites: { state: StepState; selected: { siteId: number; name: string; missing: string[] }[] };
  };
  termsVersion: string;
  acceptedTermsVersion: string | null;
  canActivate: boolean;
}

/** Who did it, for the activation record and the audit log. */
export type ActivationActor = ModuleSwitchActor;

export const ACTIVATION_AUDIT_ACTION = {
  ACTIVATED: 'savers.activated',
  TERMS_ACCEPTED: 'savers.terms_accepted',
} as const;

/** GET /savers/activation/sites/:siteId/details. */
export interface SiteDetailsView {
  siteId: number;
  siteName: string;
  address: string;
  collectionDays: string[];
  collectionStartTime: string | null;
  collectionEndTime: string | null;
  collectionInstructions: string | null;
  timezone: string | null;
}

/**
 * B00 activation (SPEC §4, R-ACT-01..05). The checklist is derived on every read from the organisation, its
 * verification record (R-ACT-03), payout account, participating sites and module switches, so it can never drift.
 * Only head office writes; view-only roles get SAVERS_VIEW_ONLY; everyone in the organisation can read the status.
 */
@Injectable()
export class ActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly markets: MarketSettingsService,
    private readonly fees: FeeService,
    private readonly modules: ModuleAccessService,
    private readonly verification: VerificationService,
    private readonly payoutAccounts: PayoutAccountsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly clock: SaversClock,
    private readonly config: ConfigService,
  ) {}

  async view(caller: ProductCaller): Promise<ActivationView> {
    const organisationId = caller.organisationId;
    const now = this.clock.now();
    const marketCode = await this.products.marketCode(organisationId, null);
    if (!marketCode) throw marketNotLive();
    const { market, settings } = await this.markets.resolve(marketCode, now);
    const { commissionBps } = await this.fees.resolveCommissionBps(organisationId, ModuleKey.SAVERS, marketCode, now);

    const [org, activation, verification, payout, saversSites] = await Promise.all([
      this.prisma.organisation.findUniqueOrThrow({
        where: { id: organisationId },
        select: { name: true, address: true, registrationNumber: true },
      }),
      this.prisma.saversActivation.findUnique({ where: { organisationId } }),
      this.verification.get(organisationId),
      this.payoutAccounts.current(organisationId),
      this.prisma.saversSite.findMany({
        where: { organisationId },
        orderBy: { siteId: 'asc' },
        select: {
          site: {
            select: {
              id: true,
              name: true,
              organisationName: true,
              address: true,
              postcode: true,
              latitude: true,
              longitude: true,
              timezone: true,
              collectionDays: true,
              collectionStartTime: true,
              collectionEndTime: true,
              collectionInstructions: true,
              marketCode: true,
            },
          },
        },
      }),
    ]);

    // Step 1: business details (from the existing account).
    const missingDetails: string[] = [];
    if (!org.name?.trim()) missingDetails.push('name');
    if (!org.address?.trim()) missingDetails.push('address');
    if (marketCode === 'AU' && !hasValidAbn(verification?.abn ?? null, verification?.abnStatus ?? null, org.registrationNumber)) {
      missingDetails.push('abn');
    }

    // Step 2: payout account.
    const due = requirementsOf(payout);
    const payoutState: StepState = !payout ? 'TODO' : payoutAccountReady(payout) ? 'DONE' : 'VERIFY';

    // Step 4: participating sites (each needs geolocation, timezone, collection hours and instructions, R-ACT-05).
    const stateRule = STATE_REQUIRES_FOOD_REGISTRATION[marketCode];
    const requiredStates = new Set<string>();
    const selected = await Promise.all(
      saversSites.map(async ({ site }) => {
        const missing: string[] = [];
        if (site.latitude === null || site.longitude === null) missing.push('geolocation');
        if (!site.timezone?.trim()) missing.push('timezone');
        if (!site.collectionDays.length || !site.collectionStartTime || !site.collectionEndTime) missing.push('collectionHours');
        if (!site.collectionInstructions?.trim()) missing.push('collectionInstructions');
        if (stateRule) {
          const state = siteState(site);
          if (!state) missing.push('state');
          else if (stateRule[state]) requiredStates.add(state);
        }
        if (!(await this.siteMarketLive(site.marketCode))) missing.push('market');
        if (!(await this.modules.isEffective(site.id, ModuleKey.SAVERS))) missing.push('saversOff');
        return { siteId: site.id, name: site.name ?? site.organisationName, missing };
      }),
    );
    const sitesState: StepState = selected.length > 0 && selected.every((s) => !s.missing.length) ? 'DONE' : 'TODO';

    // Step 3: food safety (declaration, insurance, a registration for every state that requires one).
    const registered = new Set<string>(registrationsOf(verification?.foodRegistrations).map((r) => r.state));
    const statesRequiringRegistration = [...requiredStates].sort();
    const foodSafetyDone =
      Boolean(activation?.foodSafetyDeclaredAt) &&
      Boolean(verification?.insuranceConfirmedAt) &&
      statesRequiringRegistration.every((s) => registered.has(s));

    const steps: ActivationView['steps'] = {
      businessDetails: { state: missingDetails.length ? 'TODO' : 'DONE', missing: missingDetails },
      payoutAccount: { state: payoutState, requirementsDue: payout ? due : [] },
      foodSafety: { state: foodSafetyDone ? 'DONE' : 'TODO', statesRequiringRegistration },
      sites: { state: sitesState, selected },
    };

    const status = deriveStatus(activation, Boolean(payout) || saversSites.length > 0 || registered.size > 0);
    const acceptedTermsVersion = activation?.termsVersion ?? null;
    const allDone = Object.values(steps).every((s) => s.state === 'DONE');
    const needsAcceptance = status !== SaversActivationStatus.ACTIVE || acceptedTermsVersion !== SAVERS_TERMS_VERSION;
    const canActivate =
      allDone && market.status === MarketStatus.LIVE && status !== SaversActivationStatus.SUSPENDED && needsAcceptance;

    return {
      status,
      market: {
        code: market.code,
        currency: market.currency,
        commissionBps,
        donationEnabled: settings.donationEnabled,
        donationShareBps: settings.donationShareBps,
        donationRecipientName: settings.donationRecipientName,
      },
      example: this.example(commissionBps, settings),
      steps,
      termsVersion: SAVERS_TERMS_VERSION,
      acceptedTermsVersion,
      canActivate,
    };
  }

  private example(commissionBps: number, settings: { donationEnabled: boolean; donationShareBps: number }): ActivationView['example'] {
    const { saleMinor, feeMinor } = ACTIVATION_EXAMPLE;
    const a = allocate({ grossMinor: saleMinor, feeMinor, commissionBps, donationEnabled: settings.donationEnabled, donationShareBps: settings.donationShareBps });
    return {
      saleMinor,
      feeMinor,
      netMinor: a.netMinor,
      businessGetsMinor: a.businessShareMinor,
      savefulShareMinor: a.savefulShareMinor,
      donationMinor: a.donationMinor,
      savefulKeepsMinor: a.savefulKeepsMinor,
    };
  }

  /** Step 1. Stored once on the organisation's verification (R-ACT-03); `view` says whether it is valid. */
  async saveBusinessDetails(caller: ProductCaller, abn: string): Promise<ActivationView> {
    assertHeadOffice(caller);
    await this.verification.upsert(caller.organisationId, { abn }, caller.userId);
    return this.view(caller);
  }

  /** Step 4: the details of one site that B00 asks for (its address is edited in the account). */
  async siteDetails(caller: ProductCaller, siteId: number): Promise<SiteDetailsView> {
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, organisationId: caller.organisationId },
      select: {
        id: true,
        name: true,
        organisationName: true,
        address: true,
        collectionDays: true,
        collectionStartTime: true,
        collectionEndTime: true,
        collectionInstructions: true,
        timezone: true,
      },
    });
    if (!site) throw forbiddenSite({ siteIds: [siteId] });
    const { id, name, organisationName, ...details } = site;
    return { siteId: id, siteName: name || organisationName, ...details };
  }

  async saveSiteDetails(caller: ProductCaller, siteId: number, dto: SaversSiteDetailsDto): Promise<ActivationView> {
    assertHeadOffice(caller);
    if (dto.collectionEndTime <= dto.collectionStartTime) {
      throw new BadRequestException('collectionEndTime must be after collectionStartTime');
    }
    assertValidTimezone(dto.timezone);
    const { count } = await this.prisma.site.updateMany({
      where: { id: siteId, organisationId: caller.organisationId },
      data: {
        collectionDays: dto.collectionDays,
        collectionStartTime: dto.collectionStartTime,
        collectionEndTime: dto.collectionEndTime,
        collectionInstructions: dto.collectionInstructions,
        timezone: dto.timezone,
      },
    });
    if (!count) throw forbiddenSite({ siteIds: [siteId] });
    return this.view(caller);
  }

  /** Step 3. The food registrations replace the stored list (R-ACT-03, reused by Sell More). */
  async saveFoodSafety(caller: ProductCaller, dto: SaversFoodSafetyDto): Promise<ActivationView> {
    assertHeadOffice(caller);
    await this.verification.upsert(
      caller.organisationId,
      { foodRegistrations: dto.foodRegistrations, insuranceConfirmed: true },
      caller.userId,
    );
    const declared = {
      foodSafetyDeclaredAt: this.clock.now(),
      foodSafetyDeclaredByUserId: caller.userId,
      foodSafetyDeclarationText: dto.declarationText,
    };
    await this.prisma.saversActivation.upsert({
      where: { organisationId: caller.organisationId },
      create: { organisationId: caller.organisationId, status: SaversActivationStatus.PENDING_VERIFICATION, ...declared },
      update: declared,
    });
    return this.view(caller);
  }

  /** Step 4. Replaces the participating sites. Every site must belong to the organisation and have Savers on. */
  async setSites(caller: ProductCaller, siteIds: number[]): Promise<ActivationView> {
    assertHeadOffice(caller);
    const organisationId = caller.organisationId;
    const sites = await this.prisma.site.findMany({
      where: { id: { in: siteIds }, organisationId },
      select: { id: true },
    });
    const found = new Set(sites.map((s) => s.id));
    const outside = siteIds.filter((id) => !found.has(id));
    if (outside.length) throw forbiddenSite({ siteIds: outside });
    for (const siteId of siteIds) {
      if (!(await this.modules.isEffective(siteId, ModuleKey.SAVERS))) throw moduleOff({ siteId });
    }

    await this.prisma.$transaction([
      this.prisma.saversSite.deleteMany({ where: { organisationId, siteId: { notIn: siteIds } } }),
      this.prisma.saversSite.createMany({
        data: siteIds.map((siteId) => ({ organisationId, siteId, selectedByUserId: caller.userId })),
        skipDuplicates: true,
      }),
    ]);
    return this.view(caller);
  }

  /** Step 2. Creates the payout account on first use, then a fresh onboarding link back to the app or portal. */
  async payoutLink(caller: ProductCaller, target: PayoutLinkTarget, email: string | null): Promise<{ url: string; expiresAt: string }> {
    assertHeadOffice(caller);
    const marketCode = await this.products.marketCode(caller.organisationId, null);
    const market = marketCode ? await this.markets.getMarket(marketCode) : null;
    if (!market || market.status !== MarketStatus.LIVE) throw marketNotLive(marketCode ? { marketCode } : undefined);

    const account = await this.payoutAccounts.ensure(caller.organisationId, market.code, email);
    const { returnUrl, refreshUrl } = this.returnUrls(target);
    const link = await this.provider.createAccountLink(account.providerAccountId, returnUrl, refreshUrl);
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  /** R-ACT-01/02: steps 1–4 done and the current terms accepted. Re-accepting new terms keeps the first activation date. */
  async activate(caller: ProductCaller, dto: SaversActivateDto, actor: ActivationActor): Promise<ActivationView> {
    assertHeadOffice(caller);
    if (!dto.accepted || dto.termsVersion !== SAVERS_TERMS_VERSION) {
      throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    }
    const view = await this.view(caller);
    if (view.status === SaversActivationStatus.SUSPENDED) {
      throw new ForbiddenException('Saveful Savers is suspended for this business. Contact Saveful.');
    }
    const market = await this.markets.getMarket(view.market.code);
    if (market?.status !== MarketStatus.LIVE) throw marketNotLive({ marketCode: view.market.code });
    if (view.steps.payoutAccount.state !== 'DONE') {
      throw payoutNotReady({ requirementsDue: view.steps.payoutAccount.requirementsDue });
    }
    const incomplete = (['businessDetails', 'foodSafety', 'sites'] as const).filter((k) => view.steps[k].state !== 'DONE');
    if (incomplete.length) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Finish every step before activating Saveful Savers.',
        details: { incompleteSteps: incomplete },
      });
    }

    const wasActive = view.status === SaversActivationStatus.ACTIVE;
    if (wasActive && view.acceptedTermsVersion === SAVERS_TERMS_VERSION) return view;

    const now = this.clock.now();
    const accepted = {
      status: SaversActivationStatus.ACTIVE,
      termsVersion: SAVERS_TERMS_VERSION,
      acceptedByUserId: caller.userId,
      acceptedAt: now,
      commissionBpsShown: view.market.commissionBps,
      ip: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
    };
    const row = await this.prisma.saversActivation.upsert({
      where: { organisationId: caller.organisationId },
      create: { organisationId: caller.organisationId, ...accepted, activatedAt: now },
      update: { ...accepted, ...(wasActive ? {} : { activatedAt: now }) },
    });
    await this.prisma.auditLog.create({
      data: {
        organisationId: caller.organisationId,
        actorUserId: actor.userId,
        actorName: actor.name,
        actorEmail: actor.email,
        area: AuditArea.SAVERS,
        action: wasActive ? ACTIVATION_AUDIT_ACTION.TERMS_ACCEPTED : ACTIVATION_AUDIT_ACTION.ACTIVATED,
        entityType: 'SaversActivation',
        entityId: row.id,
        entityLabel: 'Saveful Savers',
        previousValue: { termsVersion: view.acceptedTermsVersion, status: view.status } as Prisma.InputJsonValue,
        newValue: { termsVersion: SAVERS_TERMS_VERSION, commissionBpsShown: view.market.commissionBps } as Prisma.InputJsonValue,
        summary: wasActive
          ? `Accepted Saveful Savers terms ${SAVERS_TERMS_VERSION}`
          : `Activated Saveful Savers (terms ${SAVERS_TERMS_VERSION}, commission ${view.market.commissionBps / 100}%)`,
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      },
    });
    return this.view(caller);
  }

  /**
   * R-LST-10 gate for publishing, resuming and editing a listing at a site (decided in S5): the organisation is
   * ACTIVE and not suspended (SAVERS_NOT_ACTIVATED), on the current terms (SAVERS_TERMS_REQUIRED), the site was
   * selected in B00 (SAVERS_NOT_ACTIVATED), Savers is switched on there (SAVERS_MODULE_OFF), its market is LIVE
   * (SAVERS_MARKET_NOT_LIVE) and payouts are verified (SAVERS_PAYOUT_NOT_READY, R-ACT-04).
   */
  async assertCanList(organisationId: number, siteId: number): Promise<void> {
    const [activation, saversSite, payout] = await Promise.all([
      this.prisma.saversActivation.findUnique({
        where: { organisationId },
        select: { status: true, termsVersion: true, saversSuspendedAt: true },
      }),
      this.prisma.saversSite.findUnique({ where: { siteId }, select: { organisationId: true } }),
      this.prisma.payoutAccount.findUnique({ where: { organisationId } }),
    ]);
    if (!activation || activation.status !== SaversActivationStatus.ACTIVE || activation.saversSuspendedAt) {
      throw notActivated();
    }
    if (activation.termsVersion !== SAVERS_TERMS_VERSION) throw termsRequired({ termsVersion: SAVERS_TERMS_VERSION });
    if (saversSite?.organisationId !== organisationId) throw notActivated({ siteId });
    if (!(await this.modules.isEffective(siteId, ModuleKey.SAVERS))) throw moduleOff({ siteId });
    await this.markets.liveMarketForSite(siteId);
    if (!payout || !payoutAccountReady(payout)) throw payoutNotReady({ requirementsDue: payout ? requirementsOf(payout) : [] });
  }

  /** Stripe needs https return/refresh URLs: they point at our public redirect, which forwards to app or portal. */
  private returnUrls(target: PayoutLinkTarget): { returnUrl: string; refreshUrl: string } {
    const base = this.config.get<string>('SAVERS_PUBLIC_API_URL')?.replace(/\/$/, '');
    if (!base) throw new ServiceUnavailableException('SAVERS_PUBLIC_API_URL is not configured');
    const url = (result: 'RETURN' | 'REFRESH') =>
      `${base}/savers/activation/stripe-return?target=${target}&result=${result}`;
    return { returnUrl: url('RETURN'), refreshUrl: url('REFRESH') };
  }

  private async siteMarketLive(code: string | null): Promise<boolean> {
    if (!code) return false;
    return (await this.markets.getMarket(code))?.status === MarketStatus.LIVE;
  }
}

function assertHeadOffice(caller: ProductCaller): void {
  if (caller.viewOnly) throw viewOnly();
  if (!caller.isHeadOffice) {
    throw new ForbiddenException('Only the business owner or head office can set up Saveful Savers.');
  }
}

function deriveStatus(
  activation: { status: SaversActivationStatus; saversSuspendedAt: Date | null } | null,
  started: boolean,
): SaversActivationStatus {
  if (activation?.saversSuspendedAt) return SaversActivationStatus.SUSPENDED;
  if (activation?.status === SaversActivationStatus.ACTIVE) return SaversActivationStatus.ACTIVE;
  return activation || started ? SaversActivationStatus.PENDING_VERIFICATION : SaversActivationStatus.NOT_STARTED;
}

/** The verification record's ABN check, or — before one exists — the organisation's registration number. */
function hasValidAbn(abn: string | null, status: AbnStatus | null, registrationNumber: string | null): boolean {
  if (abn) return status === AbnStatus.VALID;
  const fallback = registrationNumber ? normaliseAbn(registrationNumber) : null;
  return Boolean(fallback && isValidAbn(fallback));
}

function registrationsOf(value: Prisma.JsonValue | undefined): FoodRegistration[] {
  return Array.isArray(value) ? (value as unknown as FoodRegistration[]) : [];
}

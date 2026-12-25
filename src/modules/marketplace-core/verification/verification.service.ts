import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { AbnStatus, OrganisationVerification, Prisma, SellMoreVerificationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { isValidAbn, normaliseAbn } from './abn';
import { ABN_LOOKUP_PROVIDER, AbnLookupProvider } from './abn-lookup.provider';

export const AU_STATES = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'] as const;
export type AuState = (typeof AU_STATES)[number];

export interface FoodRegistration {
  state: AuState;
  number: string;
}

export interface VerificationUpdate {
  /** null clears the ABN. */
  abn?: string | null;
  gstRegistered?: boolean | null;
  foodRegistrations?: FoodRegistration[];
  /** true records who confirmed insurance and when; false clears it. */
  insuranceConfirmed?: boolean;
}

/** Business verification, stored once per organisation and reused by Sell More (R-ACT-03, foundation #5). */
@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ABN_LOOKUP_PROVIDER) private readonly abnLookup: AbnLookupProvider,
  ) {}

  get(organisationId: number): Promise<OrganisationVerification | null> {
    return this.prisma.organisationVerification.findUnique({ where: { organisationId } });
  }

  async upsert(organisationId: number, update: VerificationUpdate, actorUserId: number): Promise<OrganisationVerification> {
    const data: Prisma.OrganisationVerificationUncheckedUpdateInput = {};

    if (update.abn !== undefined) {
      if (update.abn === null || update.abn.trim() === '') {
        data.abn = null;
        data.abnStatus = AbnStatus.UNCHECKED;
      } else {
        const abn = normaliseAbn(update.abn);
        // Store what was typed (normalised when possible) so the business can see and fix it.
        data.abn = abn ?? update.abn.trim();
        data.abnStatus = abn && isValidAbn(abn) ? AbnStatus.VALID : AbnStatus.INVALID;
        if (abn && data.abnStatus === AbnStatus.VALID) {
          const live = await this.abnLookup.lookup(abn);
          if (live && !live.active) data.abnStatus = AbnStatus.INVALID;
          if (live && live.gstRegistered !== null && update.gstRegistered === undefined) {
            data.gstRegistered = live.gstRegistered;
          }
        }
      }
    }
    if (update.gstRegistered !== undefined) data.gstRegistered = update.gstRegistered;
    if (update.foodRegistrations !== undefined) {
      data.foodRegistrations = validateFoodRegistrations(update.foodRegistrations) as unknown as Prisma.InputJsonValue;
    }
    if (update.insuranceConfirmed !== undefined) {
      data.insuranceConfirmedAt = update.insuranceConfirmed ? new Date() : null;
      data.insuranceConfirmedByUserId = update.insuranceConfirmed ? actorUserId : null;
    }

    // R-SM-VER-08: an approved Sell More business that changes its ABN is checked by Saveful again.
    if (data.abn !== undefined) {
      await this.prisma.organisationVerification.updateMany({
        where: { organisationId, sellMoreStatus: SellMoreVerificationStatus.APPROVED, NOT: { abn: data.abn as string | null } },
        data: { sellMoreStatus: SellMoreVerificationStatus.PENDING },
      });
    }

    return this.prisma.organisationVerification.upsert({
      where: { organisationId },
      create: { ...(data as Prisma.OrganisationVerificationUncheckedCreateInput), organisationId },
      update: data,
    });
  }
}

export function validateFoodRegistrations(input: FoodRegistration[]): FoodRegistration[] {
  if (!Array.isArray(input)) throw new BadRequestException('foodRegistrations must be an array');
  const seen = new Set<string>();
  return input.map((r, i) => {
    if (!AU_STATES.includes(r?.state)) throw new BadRequestException(`foodRegistrations[${i}].state is not an AU state`);
    const number = typeof r.number === 'string' ? r.number.trim() : '';
    if (!number || number.length > 64) throw new BadRequestException(`foodRegistrations[${i}].number is required (max 64)`);
    if (seen.has(r.state)) throw new BadRequestException(`foodRegistrations has ${r.state} twice`);
    seen.add(r.state);
    return { state: r.state, number };
  });
}

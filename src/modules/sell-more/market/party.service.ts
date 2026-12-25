import { Injectable } from '@nestjs/common';
import { Prisma, SellMoreBusinessType, SellMoreVerificationStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { businessTypeLabel, suburbOf } from '../access/describe';
import { mentionsName } from '../common/text-guard';

/** The `Party` of CONTRACT §A: how one business sees another. */
export interface Party {
  hidden: boolean;
  name: string | null;
  description: string;
  businessType: SellMoreBusinessType | null;
  suburb: string | null;
  state: string | null;
  verified: boolean;
}

export interface BusinessInfo {
  name: string;
  /** The registered name, when a brand name is shown. */
  legalName?: string;
  businessType: SellMoreBusinessType | null;
  verified: boolean;
}

interface SiteInfo {
  address: string | null;
  state: string | null;
}

/** Names and types of organisations, for the presenters only. Never send a BusinessInfo itself. */
@Injectable()
export class SellMoreParties {
  constructor(private readonly prisma: PrismaService) {}

  /** Inside a transaction pass `db`, so it doesn't need a second connection. */
  async load(organisationIds: readonly number[], db: PrismaService | Prisma.TransactionClient = this.prisma): Promise<Map<number, BusinessInfo>> {
    const rows = await db.organisation.findMany({
      where: { id: { in: [...new Set(organisationIds)] } },
      select: { id: true, name: true, brandName: true, sellMoreProfile: { select: { businessType: true } }, verification: { select: { sellMoreStatus: true } } },
    });
    return new Map(
      rows.map((o) => [
        o.id,
        { name: o.brandName?.trim() || o.name, legalName: o.name, businessType: o.sellMoreProfile?.businessType ?? null, verified: o.verification?.sellMoreStatus === SellMoreVerificationStatus.APPROVED },
      ]),
    );
  }

  async one(organisationId: number, db: PrismaService | Prisma.TransactionClient = this.prisma): Promise<BusinessInfo> {
    return (await this.load([organisationId], db)).get(organisationId) ?? { name: '', businessType: null, verified: false };
  }
}

/** R-SM-MKT-04: while `hidden`, only a general description, the suburb and the state. */
export function party(info: BusinessInfo | undefined, site: SiteInfo | null, hide: { hidden: boolean; description: string | null } = { hidden: false, description: null }): Party {
  const suburb = suburbOf(site?.address);
  return {
    hidden: hide.hidden,
    name: hide.hidden ? null : (info?.name ?? null),
    description: hide.hidden ? (hide.description ?? 'Verified food business') : businessTypeLabel(info?.businessType ?? null),
    businessType: info?.businessType ?? null,
    // An address typed as "Riverside Dairy, VIC" would name the business.
    suburb: hide.hidden && mentionsName(suburb, [info?.name, info?.legalName]) ? null : suburb,
    state: site?.state ?? null,
    verified: info?.verified ?? false,
  };
}

/** What to call a party in a sentence. */
export const partyName = (p: Party): string => p.name ?? p.description;

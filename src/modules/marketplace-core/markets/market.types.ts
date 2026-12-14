import { MarketStatus } from '@prisma/client';

export interface MarketInfo {
  code: string;
  name: string;
  currency: string;
  taxName: string;
  taxRateBps: number;
  timezoneDefault: string;
  status: MarketStatus;
}

export interface AllergenLabel {
  key: string;
  label: string;
}

export interface MarketDateRules {
  /** Local time applied when a use-by date has no time, e.g. "23:59" (SPEC §3). */
  noTimeUseByMeans: string;
}

/** One effective-dated settings row (SPEC §3). */
export interface MarketSettings {
  versionId: number;
  effectiveFrom: Date;
  commissionBps: number;
  donationEnabled: boolean;
  donationShareBps: number;
  donationRecipientName: string | null;
  estimatedFeeBps: number;
  estimatedFeeFixedMinor: number;
  cancellationCutoffMinutes: number;
  noShowGraceMinutes: number;
  reservationTtlSeconds: number;
  issueReportWindowHours: number;
  purchaseLimitsEnabled: boolean;
  defaultMaxPerCustomer: number | null;
  minBagDiscountBps: number | null;
  minItemDiscountBps: number | null;
  minOrderTotalMinor: number | null;
  noShowFlagThreshold: number;
  issueFlagThreshold: number;
  flagWindowDays: number;
  allergenLabels: AllergenLabel[];
  dateRules: MarketDateRules;
}

export interface ResolvedMarketSettings {
  market: MarketInfo;
  settings: MarketSettings;
}

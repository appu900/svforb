import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** D01 food by outcome (CONTRACT B.7, PB1). Kilograms to 3 decimals, from the outcome ledger (R-MFC-01). */
export class SaversOutcomesDto {
  @ApiProperty({ description: 'SOLD_TO_CONSUMER kg (collected Savers orders): "Sold to customers"' }) soldToCustomersKg!: number;
  @ApiProperty({ description: 'SOLD_TO_BUSINESS kg (Sell More): "Sold to businesses"' }) soldToBusinessesKg!: number;
  @ApiProperty({ description: 'DONATED kg (Connect collected): "Donated (Connect)"' }) donatedKg!: number;
  @ApiProperty({
    description:
      'Food recorded through the Make Food Count pathways (DISCARDED + WITHDRAWN_TO_RETAIL + OTHER_UNCONFIRMED kg, the same pathways GET /mfc/insights shows in its `savers` block): "Recorded (MFC)"',
  })
  mfcRecordedKg!: number;
  @ApiPropertyOptional({ type: () => SaversOutcomesDto, description: '`prior=true`: the previous equal-length period' })
  prior?: SaversOutcomesDto;
}

/** D01 needs attention (CONTRACT B.7, PB1). Counts in scope, as of now. */
export class SaversNeedsAttentionDto {
  @ApiProperty({ description: 'Paid orders whose collection window is open now and are not collected yet' }) awaitingCollectionNow!: number;
  @ApiProperty({ description: 'LIVE listings with stock left whose collection window closes within 2 hours' }) listingsEndingWithStock!: number;
  @ApiProperty({ description: 'Listings that ended in the last 7 days with units left that were not relisted, donated or closed (B16)' })
  leftoverNotDonated!: number;
  @ApiProperty({ description: 'Orders whose payout failed (payout status FAILED)' }) failedPayouts!: number;
  @ApiProperty({ description: 'Customer issues waiting for the business (OPEN or AWAITING_BUSINESS)' }) issuesToReply!: number;
}

export class SaversSiteRowDto {
  @ApiProperty() siteId!: number;
  @ApiProperty() siteName!: string;
  @ApiProperty({ nullable: true, type: String, description: 'AU state from the postcode' }) state!: string | null;
  @ApiProperty({ nullable: true, type: String, description: "The site's current enterprise group" }) groupName!: string | null;
  @ApiProperty({ nullable: true, type: String }) clusterName!: string | null;
  @ApiProperty({ nullable: true, type: String }) territoryName!: string | null;
  @ApiProperty({ description: 'R-RPT-05' }) salesMinor!: number;
  @ApiProperty({ description: 'R-RPT-02' }) unitsSold!: number;
  @ApiProperty({ description: 'R-RPT-04 whole percent' }) sellThroughPct!: number;
  @ApiProperty({ description: 'Collected / (collected + no-show) orders, whole percent' }) collectedPct!: number;
  @ApiProperty({ description: 'SOLD_TO_CONSUMER kg' }) foodSavedKg!: number;
  @ApiProperty() donatedKg!: number;
  @ApiProperty({ description: 'R-RPT-06' }) netEarningsMinor!: number;
}

class SaversTopSiteDto {
  @ApiProperty() name!: string;
  @ApiProperty() salesMinor!: number;
}

class SaversLowestSiteDto {
  @ApiProperty() name!: string;
  @ApiProperty() sellThroughPct!: number;
}

export class SaversSitesSummaryDto {
  @ApiProperty({ description: 'All shown sites together: collected / (collected + no-show) orders, whole percent' }) collectedPct!: number;
  @ApiProperty({ description: 'Sites with at least one unit sold' }) sitesSold!: number;
  @ApiProperty({ description: 'Sites with donated kg > 0' }) sitesDonated!: number;
  @ApiProperty({ type: SaversTopSiteDto, nullable: true, description: 'Highest sales; null when nothing sold' }) topSite!: SaversTopSiteDto | null;
  @ApiProperty({ type: SaversLowestSiteDto, nullable: true, description: 'Lowest sell-through among sites that listed; null when none listed' })
  lowestSellThroughSite!: SaversLowestSiteDto | null;
}

export class SaversSitesDto {
  @ApiProperty({ type: [SaversSiteRowDto], description: 'Every site in scope; `sort` (default SALES) descending, then name' })
  rows!: SaversSiteRowDto[];
  @ApiProperty({ type: SaversSitesSummaryDto }) summary!: SaversSitesSummaryDto;
  @ApiPropertyOptional({ type: () => SaversSitesDto, description: '`prior=true`: the previous equal-length period' })
  prior?: SaversSitesDto;
}

export const EXPORT_SECTIONS = ['overview', 'outcomes', 'sites', 'customers', 'donations', 'listings'] as const;
export type SaversExportSection = (typeof EXPORT_SECTIONS)[number];

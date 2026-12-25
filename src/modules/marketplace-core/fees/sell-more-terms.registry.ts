import { Injectable } from '@nestjs/common';

/** What a business pays for Sell More, as the plan pages show it (CONTRACT B.11). `terms` is CONTRACT B.1 FeeTerms. */
export interface SellMoreTermsView {
  terms: object;
  /** false until the market's launch rate is switched on */
  active: boolean;
  /** Local date the first monthly fee can start: the 1st of next month */
  startsOn: string;
}

export type SellMoreTermsSource = (organisationId: number) => Promise<SellMoreTermsView | null>;

/** Savers and this folder never import Sell More, so Sell More hands its terms over here on start-up. */
@Injectable()
export class SellMoreTermsRegistry {
  private source: SellMoreTermsSource | null = null;

  register(source: SellMoreTermsSource): void {
    this.source = source;
  }

  /** null while Sell More is not loaded or the market has no Sell More settings. */
  async forOrganisation(organisationId: number): Promise<SellMoreTermsView | null> {
    return this.source ? this.source(organisationId) : null;
  }
}

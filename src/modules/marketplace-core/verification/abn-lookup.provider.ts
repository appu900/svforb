/**
 * Live ABN lookup (ABR API) is a later option (Sell More SM1). S1 ships the interface only;
 * VerificationService works from the checksum until a provider is bound.
 */
export interface AbnLookupResult {
  active: boolean;
  entityName: string | null;
  gstRegistered: boolean | null;
}

export interface AbnLookupProvider {
  lookup(abn: string): Promise<AbnLookupResult | null>;
}

export const ABN_LOOKUP_PROVIDER = Symbol('ABN_LOOKUP_PROVIDER');

/** Default: no live lookup. */
export class NoAbnLookupProvider implements AbnLookupProvider {
  async lookup(): Promise<AbnLookupResult | null> {
    return null;
  }
}

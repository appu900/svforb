import { AU_STATES, AuState } from '../../marketplace-core/verification/verification.service';

/**
 * Current Saveful Savers terms for businesses (R-ACT-02). Bump when the terms change: every organisation must accept
 * the new version again before its next listing (S5 checks with SAVERS_TERMS_REQUIRED).
 */
export const SAVERS_TERMS_VERSION = 'savers-business-2026-12';

/**
 * B00 terms example (SPEC §4 step 5): a $10.00 sale with the brief's example processing fee of $0.50, through the
 * real allocation formula and the organisation's commission → "You get $7.60" at 20% (S1 handoff decision).
 */
export const ACTIVATION_EXAMPLE = { saleMinor: 1000, feeMinor: 50 } as const;

/**
 * stateRequiresFoodRegistration per market (SPEC §4 step 3): default required in every AU state. Markets not listed
 * have no state rule.
 */
export const STATE_REQUIRES_FOOD_REGISTRATION: Readonly<Record<string, Readonly<Record<AuState, boolean>>>> = {
  AU: Object.fromEntries(AU_STATES.map((s) => [s, true])) as Record<AuState, boolean>,
};

/** Where Stripe's onboarding comes back to. */
export const APP_RETURN_URL = 'savefulbusiness://savers/activation';
export const PORTAL_RETURN_PATH = '/business/savers/activation';

/** Requests per minute per IP on the public stripe-return redirect. */
export const STRIPE_RETURN_RATE_LIMIT = 30;

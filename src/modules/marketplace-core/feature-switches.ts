/**
 * Sell More master switch (SM0). Off by default: every Sell More route is 404 and no Sell More job runs.
 * Separate from SAVERS_ENABLED, so either can be released on its own. Lives in marketplace-core because the shared
 * product, taxonomy and module routes need it, and marketplace-core never imports from `sell-more`.
 */
export function sellMoreEnabled(): boolean {
  return process.env.SELL_MORE_ENABLED === 'true';
}

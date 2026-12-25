/**
 * Sell More master switch (SM0). On by default since 25 Dec 2026; `SELL_MORE_ENABLED=false` switches everything off: every
 * Sell More route is 404 and no Sell More job runs. A business still can't trade until Saveful approves it (R-SM-VER).
 * Separate from SAVERS_ENABLED, so either can be released on its own. Lives in marketplace-core because the shared
 * product, taxonomy and module routes need it, and marketplace-core never imports from `sell-more`.
 */
export function sellMoreEnabled(): boolean {
  const value = process.env.SELL_MORE_ENABLED?.trim().toLowerCase();
  // Anything but "true" or nothing is off, so a typing mistake never switches it on.
  return !value || value === 'true';
}

/**
 * Saveful Savers master switch. Off by default: Savers stays hidden until release.
 * Set SAVERS_ENABLED=true (and restart) to turn it on.
 */
export function saversEnabled(): boolean {
  return process.env.SAVERS_ENABLED === 'true';
}

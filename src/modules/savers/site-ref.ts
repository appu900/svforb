/**
 * CONTRACT §A: consumer-facing payloads (internal API, events) address a site as `siteRef = "site_" + id`.
 * Business routes keep the Int `siteId`.
 */
const SITE_REF = /^site_([1-9]\d{0,9})$/;

export function toSiteRef(siteId: number): string {
  return `site_${siteId}`;
}

/** The site id, or null when the ref is not a well-formed siteRef (or out of Int range). */
export function parseSiteRef(ref: string): number | null {
  const m = SITE_REF.exec(ref);
  if (!m) return null;
  const id = Number(m[1]);
  return id <= 2_147_483_647 ? id : null;
}

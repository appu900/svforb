export interface SiteHours {
  collectionDays: string[];
  collectionStartTime: string | null;
  collectionEndTime: string | null;
  collectionInstructions: string | null;
}

export type Defaults = {
  defaultWindowStartLocal: string | null;
  defaultWindowEndLocal: string | null;
  collectionInstructions: string | null;
  collectionDays: string[];
  collectionStartLocal: string | null;
  collectionEndLocal: string | null;
  updatedAt: Date;
} | null;

/**
 * Effective collection hours for R-LST-03 warnings and B06 prefill: the Savers hours when saved, else the site's own
 * (Connect) hours, which are only read.
 */
export function effectiveHours(site: SiteHours, d: Defaults): { collectionDays: string[]; collectionStartTime: string | null; collectionEndTime: string | null } {
  if (d && d.collectionDays.length && d.collectionStartLocal && d.collectionEndLocal) {
    return { collectionDays: d.collectionDays, collectionStartTime: d.collectionStartLocal, collectionEndTime: d.collectionEndLocal };
  }
  return { collectionDays: site.collectionDays, collectionStartTime: site.collectionStartTime, collectionEndTime: site.collectionEndTime };
}


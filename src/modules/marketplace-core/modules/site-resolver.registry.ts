import { Injectable } from '@nestjs/common';

/** Finds the site an entity belongs to, e.g. listing id → siteId. null when the entity does not exist. */
export type SiteResolver = (id: number) => Promise<number | null>;

/**
 * Named resolvers for @RequiresSiteModule(..., { idResolver }) on routes whose `:id` is not a site
 * (listing, order, collection). Later milestones register theirs at module init.
 */
@Injectable()
export class SiteResolverRegistry {
  private readonly resolvers = new Map<string, SiteResolver>();

  register(name: string, resolver: SiteResolver): void {
    if (this.resolvers.has(name)) throw new Error(`Site resolver "${name}" is already registered`);
    this.resolvers.set(name, resolver);
  }

  get(name: string): SiteResolver | undefined {
    return this.resolvers.get(name);
  }
}

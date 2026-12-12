import * as fs from 'fs';
import * as path from 'path';
import {
  DECLINER_INVITATION_STATUSES, declinerInvitationWhere, declinerOrgIds, declinerVisibleSql, isDeclinerOf,
} from './decliner.rules';

/**
 * X3 (docs/preferred-charities/SPEC.md §4): a charity org that declined or
 * withdrew never sees or claims that collection. Like exclusivity, it must
 * hold at every discovery path, so the call sites are asserted too.
 */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('X3 decliner hiding: the shared fragment', () => {
  it('only DECLINED and WITHDRAWN hide a collection', () => {
    expect(DECLINER_INVITATION_STATUSES).toEqual(['DECLINED', 'WITHDRAWN']);
  });

  it('SQL: a NOT EXISTS on the viewer org, bound as a parameter', () => {
    const sql = declinerVisibleSql('fl', 7);
    expect(sql.sql).toContain('NOT EXISTS');
    expect(sql.sql).toContain('pcc."masterListingId" = "fl".id');
    expect(sql.sql).toContain("pci.status IN ('DECLINED', 'WITHDRAWN')");
    expect(sql.values).toEqual([7]);
  });

  it('SQL: a viewer with no organisation hides nothing', () => {
    expect(declinerVisibleSql('fl', null).sql).toBe('TRUE');
  });

  it('Prisma: the invitation where for one listing and org', () => {
    expect(declinerInvitationWhere(900, 7)).toEqual({
      charityOrgId: 7,
      status: { in: ['DECLINED', 'WITHDRAWN'] },
      collection: { masterListingId: 900 },
    });
  });

  it('isDeclinerOf / declinerOrgIds read invitations through the master listing', async () => {
    const db: any = {
      consolidatedCharityInvitation: {
        findFirst: jest.fn(async ({ where }: any) => (where.charityOrgId === 7 ? { id: 1 } : null)),
        findMany: jest.fn(async () => [{ charityOrgId: 7 }, { charityOrgId: 8 }, { charityOrgId: 7 }]),
      },
    };
    expect(await isDeclinerOf(db, 900, 7)).toBe(true);
    expect(await isDeclinerOf(db, 900, 3)).toBe(false);
    expect(await isDeclinerOf(db, 900, null)).toBe(false);
    expect([...(await declinerOrgIds(db, 900))]).toEqual([7, 8]);
    expect(db.consolidatedCharityInvitation.findMany.mock.calls[0][0].where.collection).toEqual({ masterListingId: 900 });
  });
});

describe('X3 decliner hiding is enforced everywhere', () => {
  it('nearby listings: both query blocks (rows and count)', () => {
    const src = read('src/modules/foodlisting/services/food.listing.service.ts');
    expect((src.match(/declinerVisibleSql\('fl', claimantOrgId\)/g) ?? []).length).toBe(2);
  });

  it('listing detail: 404 before the cache is read', () => {
    const src = read('src/modules/foodlisting/services/food.listing.service.ts');
    const fn = src.slice(src.indexOf('async getListingById'));
    const check = fn.indexOf('isDeclinerOf(this.prisma, id, viewerOrgId)');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(fn.indexOf('this.cache.getListing(id)'));
  });

  it('POST /claims: 403 for a decliner, inside the locked claim', () => {
    const src = read('src/modules/claims/services/claims.service.ts');
    expect(src).toContain('isDeclinerOf(tx, listing.id, caller.orgId)');
  });

  it('new-listing alert: decliner orgs are removed from the recipients', () => {
    const src = read('src/modules/foodlisting/workers/listing.worker.ts');
    const fn = src.slice(src.indexOf('private async handleNewListing'));
    expect(fn.indexOf('declinerOrgIds(this.prisma, listingId)')).toBeGreaterThan(-1);
    expect(fn.indexOf('declinerOrgIds')).toBeLessThan(fn.indexOf('siteAccessUsers'));
  });
});

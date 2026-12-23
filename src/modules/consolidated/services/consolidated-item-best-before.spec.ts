import { ConsolidatedPublishService } from './consolidated-publish.service';

/**
 * Per-item use-by: each master item carries the date of the site it came from, so one
 * site's bread due today doesn't make the whole collection "use by today" for the charity.
 */
describe('Consolidated per-item use-by', () => {
  const today = new Date('2026-12-23T12:59:00Z');
  const tomorrow = new Date('2026-12-24T12:59:00Z');

  const service = Object.create(ConsolidatedPublishService.prototype) as any;

  const collection = (overrides: Record<string, unknown> = {}) => ({
    status: 'SUBMISSIONS_CLOSED',
    pickupEndAt: new Date('2026-12-23T01:30:00Z'),
    contributions: [
      { id: 1, status: 'RECEIVED', receiptStatus: 'RECEIVED', site: { name: 'Princes pier' },
        listing: { bestBefore: today, needsRefrigeration: false, needsAmbient: true, needsFreezer: false,
          needsHot: false, needsReheating: false, allergens: [], photoUrls: [] } },
      { id: 2, status: 'RECEIVED', receiptStatus: 'RECEIVED', site: { name: 'S4B.com.au' },
        listing: { bestBefore: tomorrow, needsRefrigeration: false, needsAmbient: true, needsFreezer: false,
          needsHot: false, needsReheating: false, allergens: [], photoUrls: [] } },
    ],
    items: [
      { id: 11, contributionId: 1, siteId: 210, name: 'Bread', category: null, submittedQtyKg: 2, verifiedQtyKg: 2, outcome: 'PENDING' },
      { id: 12, contributionId: 2, siteId: 211, name: 'Salads', category: null, submittedQtyKg: 2, verifiedQtyKg: 2, outcome: 'PENDING' },
    ],
    ...overrides,
  });

  it('the preview gives each item its own site\'s use-by; the listing keeps the earliest', () => {
    const preview = service.buildPreview(collection());

    expect(preview.items.map((i: any) => [i.name, i.bestBefore])).toEqual([
      ['Bread', today],
      ['Salads', tomorrow],
    ]);
    expect(preview.bestBefore).toEqual(today);
  });

  it('publishing stamps each master item with the use-by of the site it came from', async () => {
    const tx: any = {
      foodItem: {
        findMany: jest.fn(async () => [{ id: 901 }, { id: 902 }]),
        update: jest.fn(async () => undefined),
      },
      consolidatedItem: { update: jest.fn(async () => undefined) },
    };
    const c = collection();

    await service.linkMasterItems(tx, 900, c.items, service.itemBestBefores(c));

    expect(tx.foodItem.update).toHaveBeenCalledWith({ where: { id: 901 }, data: { bestBefore: today } });
    expect(tx.foodItem.update).toHaveBeenCalledWith({ where: { id: 902 }, data: { bestBefore: tomorrow } });
    expect(tx.consolidatedItem.update).toHaveBeenCalledWith({ where: { id: 11 }, data: { masterFoodItemId: 901 } });
  });

  it('a contribution without a listing leaves its items undated', () => {
    const map = service.itemBestBefores({ contributions: [{ id: 1, listing: null }, { id: 2, listing: { bestBefore: today } }] });

    expect(map.get(1)).toBeUndefined();
    expect(map.get(2)).toEqual(today);
  });
});

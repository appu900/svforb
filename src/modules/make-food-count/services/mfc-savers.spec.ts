import { OutcomePathway } from '@prisma/client';
import { emptySaversBlock, saversBlock } from './mfc-savers';

const row = (pathway: OutcomePathway, siteId: number, units: number, kg: number, unknownWeightUnits = 0) => ({
  pathway,
  siteId,
  units,
  kg,
  unknownWeightUnits,
});

describe('MFC savers block (Savers S11b, R-MFC-03)', () => {
  it('food saved = sold + donated; discarded is the only waste; no-show in units only; unknown weights counted, not guessed', () => {
    const block = saversBlock(
      [
        row(OutcomePathway.SOLD_TO_CONSUMER, 1, 8, 4, 0),
        row(OutcomePathway.SOLD_TO_CONSUMER, 2, 3, 0, 3),
        row(OutcomePathway.DONATED, 1, 2, 1.255),
        row(OutcomePathway.DISCARDED, 1, 1, 0.5),
        row(OutcomePathway.WITHDRAWN_TO_RETAIL, 2, 2, 1),
        row(OutcomePathway.OTHER_UNCONFIRMED, 2, 1, 0, 1),
        row(OutcomePathway.NO_SHOW, 1, 4, 2, 0),
      ],
      new Map([[1, 'South Yarra']]),
    );
    expect(block).toEqual({
      foodSavedKg: 5.26,
      soldToCustomersKg: 4,
      donatedKg: 1.26,
      discardedKg: 0.5,
      withdrawnToRetailKg: 1,
      otherKg: 0,
      noShowUnits: 4,
      unknownWeightUnits: 4,
      weightBasis: 'ESTIMATED',
      byPathway: [
        { pathway: 'SOLD_TO_CONSUMER', units: 11, kg: 4 },
        { pathway: 'DONATED', units: 2, kg: 1.26 },
        { pathway: 'WITHDRAWN_TO_RETAIL', units: 2, kg: 1 },
        { pathway: 'DISCARDED', units: 1, kg: 0.5 },
        { pathway: 'NO_SHOW', units: 4, kg: 0 },
        { pathway: 'OTHER_UNCONFIRMED', units: 1, kg: 0 },
      ],
      bySite: [
        { siteId: 1, siteName: 'South Yarra', kg: 5.26 },
        { siteId: 2, siteName: 'Site 2', kg: 0 },
      ],
    });
  });

  it('empty → zeros, no rows', () => {
    expect(emptySaversBlock()).toMatchObject({ foodSavedKg: 0, noShowUnits: 0, unknownWeightUnits: 0, byPathway: [], bySite: [] });
  });
});

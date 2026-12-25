import { SellMoreBusinessType } from '@prisma/client';
import { hiddenDescription, suburbOf } from './describe';

describe('hidden seller description (R-SM-MKT-04)', () => {
  it.each([
    [{ state: 'VIC', businessType: SellMoreBusinessType.MANUFACTURER, categoryKey: 'DAIRY_EGGS' }, 'Victorian dairy manufacturer'],
    [{ state: 'NSW', businessType: SellMoreBusinessType.GROWER, categoryKey: 'FRUIT_VEG' }, 'NSW fresh produce grower'],
    [{ state: null, businessType: null, categoryKey: 'OTHER' }, 'Food business'],
  ])('%j', (input, text) => expect(hiddenDescription(input)).toBe(text));
});

describe('suburb', () => {
  it.each([
    ['12 Dairy Drive, Dandenong South VIC 3175', 'Dandenong South'],
    ['80 Bay Street, Port Melbourne, VIC 3207, Australia', 'Port Melbourne'],
    ['12 Dairy Drive', null],
    ['', null],
    [null, null],
  ])('%s', (address, suburb) => expect(suburbOf(address)).toBe(suburb));
});

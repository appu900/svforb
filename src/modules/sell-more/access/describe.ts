import { SellMoreBusinessType } from '@prisma/client';

const STATE: Record<string, string> = {
  ACT: 'ACT',
  NSW: 'NSW',
  NT: 'Northern Territory',
  QLD: 'Queensland',
  SA: 'South Australian',
  TAS: 'Tasmanian',
  VIC: 'Victorian',
  WA: 'Western Australian',
};

export const STATE_NAME: Record<string, string> = {
  ACT: 'Australian Capital Territory',
  NSW: 'New South Wales',
  NT: 'Northern Territory',
  QLD: 'Queensland',
  SA: 'South Australia',
  TAS: 'Tasmania',
  VIC: 'Victoria',
  WA: 'Western Australia',
};

const TYPE: Record<SellMoreBusinessType, string> = {
  GROWER: 'grower',
  MANUFACTURER: 'manufacturer',
  WHOLESALER: 'wholesaler',
  DISTRIBUTOR: 'distributor',
  RETAILER: 'retailer',
  FOOD_SERVICE: 'food service business',
  BIOENERGY: 'bioenergy business',
  FOOD_RECOVERY: 'food recovery business',
  OTHER: 'food business',
};

/** The word for a category in front of the business type; a category that isn't listed adds nothing. */
const CATEGORY: Record<string, string> = {
  SANDWICHES_WRAPS: 'sandwich',
  BAKERY: 'bakery',
  FRUIT_VEG: 'fresh produce',
  DAIRY_EGGS: 'dairy',
  MEAT_SEAFOOD: 'meat and seafood',
  PREPARED_MEALS: 'ready meal',
  PANTRY: 'pantry',
  DRINKS: 'drinks',
};

/** "Victorian dairy manufacturer" (R-SM-MKT-04): what buyers see while a seller hides its name. Never anything typed. */
export function hiddenDescription(input: { state: string | null; businessType: SellMoreBusinessType | null; categoryKey?: string | null }): string {
  const words = [input.state ? (STATE[input.state] ?? input.state) : null, input.categoryKey ? CATEGORY[input.categoryKey] : null, TYPE[input.businessType ?? SellMoreBusinessType.OTHER]].filter(Boolean);
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function businessTypeLabel(type: SellMoreBusinessType | null): string {
  const text = TYPE[type ?? SellMoreBusinessType.OTHER];
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ADDRESS_END = /^(.*?),?\s+(?:ACT|NSW|NT|QLD|SA|TAS|VIC|WA)(?:,?\s+\d{4})?(?:,?\s+Australia)?$/i;
const NOT_A_SUBURB =
  /\d|\b(?:road|rd|street|drive|dr|avenue|ave|lane|ln|court|ct|crescent|cres|highway|hwy|parade|pde|place|pl|way|close|boulevard|blvd|terrace|tce|circuit|cct|lot|unit|shop|suite|level|floor|warehouse|factory|building|po box|pty|ltd|limited)\b|\S\s+st\b/i;

/**
 * "12 Dairy Drive, Dandenong South VIC 3175" → "Dandenong South". Buyers see this while a seller is hidden, so it is null
 * whenever the part before the state could be more than a suburb ("Lot 5 Old Farm Road Shepparton VIC 3630").
 */
export function suburbOf(address: string | null | undefined): string | null {
  const m = ADDRESS_END.exec((address ?? '').trim());
  const last = m?.[1].split(',').at(-1)?.trim();
  return last && !NOT_A_SUBURB.test(last) ? last : null;
}

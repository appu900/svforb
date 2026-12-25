import { Prisma, SellMoreFormatKey } from '@prisma/client';
import { batchKey, formatUnits, kgNumber, orderedQuantity, packagingLabel, quantity, toUnits, weightKg } from './packaging';

const YOGHURT = { unitsPerCarton: 12, cartonsPerPallet: 40 };
const LOOSE = { unitsPerCarton: null, cartonsPerPallet: null };

describe('packaging (R-SM-INV-01/02)', () => {
  it('20 pallets × 40 × 12 = 800 cartons, 9,600 products, 9,600 kg', () => {
    const units = toUnits({ pallets: 20 }, YOGHURT);
    expect(quantity(units, YOGHURT)).toEqual({ units: 9600, cartons: 800, pallets: 20, label: '20 pallets' });
    expect(kgNumber(weightKg(units, new Prisma.Decimal('1.000')))).toBe(9600);
  });

  it.each([
    [{ pallets: 3, cartons: 4 }, '3 pallets, 4 cartons'],
    [{ cartons: 1 }, '1 carton'],
    [{ pallets: 1, cartons: 1, units: 5 }, '1 pallet, 1 carton, 5 products'],
    [{ units: 500 }, '1 pallet, 1 carton, 8 products'],
  ])('%j → %s', (input, label) => expect(quantity(toUnits(input, YOGHURT), YOGHURT).label).toBe(label));

  it('no packaging: only single products', () => {
    expect(quantity(7, LOOSE)).toEqual({ units: 7, cartons: null, pallets: null, label: '7 products' });
    expect(() => toUnits({ cartons: 2 }, LOOSE)).toThrow(expect.objectContaining({ code: 'SELL_MORE_PACKAGING_REQUIRED' }));
    expect(packagingLabel(LOOSE)).toBeNull();
  });

  it.each([[{}], [{ units: 0 }], [{ pallets: 1e9 }]])('refuses %j', (input) => {
    expect(() => toUnits(input, YOGHURT)).toThrow(expect.objectContaining({ code: 'SELL_MORE_INVALID_QUANTITY' }));
  });

  it('13 kg cartons sold as one unit, and weights that floats get wrong', () => {
    expect(kgNumber(weightKg(96, new Prisma.Decimal('13')))).toBe(1248);
    expect(kgNumber(weightKg(3, new Prisma.Decimal('0.1')))).toBe(0.3);
    expect(weightKg(10, null)).toBeNull();
  });

  it('ordered quantities use the words of the order', () => {
    expect(orderedQuantity(SellMoreFormatKey.PALLET, 2, 960, YOGHURT).label).toBe('2 pallets (80 cartons)');
    expect(orderedQuantity(SellMoreFormatKey.WHOLE_LOT, 1, 9600, YOGHURT).label).toBe('Whole lot · 20 pallets');
    expect(formatUnits(SellMoreFormatKey.WHOLE_LOT, 1, YOGHURT, 480)).toBe(480);
  });

  it('batch numbers compare without spaces or case', () => expect(batchKey(' l 2391 ')).toBe('L2391'));
});

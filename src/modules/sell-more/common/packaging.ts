import { Prisma, SellMoreFormatKey } from '@prisma/client';
import { sellMoreError } from '../sell-more.errors';

/** Everything is stored in single products ("units"); cartons and pallets are worked out here and nowhere else. */
export interface Packaging {
  unitsPerCarton: number | null;
  cartonsPerPallet: number | null;
}

export interface Quantity {
  units: number;
  cartons: number | null;
  pallets: number | null;
  label: string;
}

/** Far above any real lot, and safe in a 32-bit column. */
export const MAX_UNITS = 100_000_000;

const nf = new Intl.NumberFormat('en-AU');
export const count = (n: number, one: string): string => `${nf.format(n)} ${one}${n === 1 ? '' : 's'}`;

const WORD: Record<Exclude<SellMoreFormatKey, 'WHOLE_LOT'>, string> = { UNIT: 'product', CARTON: 'carton', PALLET: 'pallet' };

/** Units in one of a format; null when the packaging isn't known. The whole lot is not a fixed size. */
export function unitsPer(format: SellMoreFormatKey, p: Packaging): number | null {
  if (format === SellMoreFormatKey.UNIT) return 1;
  if (format === SellMoreFormatKey.CARTON) return p.unitsPerCarton;
  if (format === SellMoreFormatKey.PALLET) return p.unitsPerCarton && p.cartonsPerPallet ? p.unitsPerCarton * p.cartonsPerPallet : null;
  return null;
}

/** "3 pallets, 4 cartons" (R-SM-INV-02): largest first, whatever is left over last. */
export function quantity(units: number, p: Packaging): Quantity {
  const carton = unitsPer(SellMoreFormatKey.CARTON, p);
  const pallet = unitsPer(SellMoreFormatKey.PALLET, p);
  const parts: string[] = [];
  let rest = units;
  for (const [size, word] of [
    [pallet, 'pallet'],
    [carton, 'carton'],
    [1, 'product'],
  ] as const) {
    if (!size) continue;
    const n = Math.floor(rest / size);
    if (n > 0) parts.push(count(n, word));
    rest -= n * size;
  }
  const zero = count(0, pallet ? 'pallet' : carton ? 'carton' : 'product');
  return {
    units,
    cartons: carton ? Math.floor(units / carton) : null,
    pallets: pallet ? Math.floor(units / pallet) : null,
    label: parts.length ? parts.join(', ') : zero,
  };
}

/** What was ordered, in the words it was ordered in: "40 cartons", "2 pallets (80 cartons)", "Whole lot · 20 pallets". */
export function orderedQuantity(format: SellMoreFormatKey, amount: number, units: number, p: Packaging): Quantity {
  const q = quantity(units, p);
  if (format === SellMoreFormatKey.WHOLE_LOT) return { ...q, label: `Whole lot · ${q.label}` };
  const base = count(amount, WORD[format]);
  return { ...q, label: format === SellMoreFormatKey.PALLET && q.cartons ? `${base} (${count(q.cartons, 'carton')})` : base };
}

/** Pallets, cartons and single products typed together → units. Needs the packaging for what is used. */
export function toUnits(input: { pallets?: number | null; cartons?: number | null; units?: number | null }, p: Packaging): number {
  const carton = unitsPer(SellMoreFormatKey.CARTON, p);
  const pallet = unitsPer(SellMoreFormatKey.PALLET, p);
  if ((input.cartons && !carton) || (input.pallets && !pallet)) throw sellMoreError('PACKAGING_REQUIRED');
  const total = (input.pallets ?? 0) * (pallet ?? 0) + (input.cartons ?? 0) * (carton ?? 0) + (input.units ?? 0);
  if (!Number.isSafeInteger(total) || total < 1 || total > MAX_UNITS) throw sellMoreError('INVALID_QUANTITY', 'Enter how much stock you have.');
  return total;
}

/** `{ format, amount }` → units. The whole lot means everything that is available. */
export function formatUnits(format: SellMoreFormatKey, amount: number, p: Packaging, available: number): number {
  if (format === SellMoreFormatKey.WHOLE_LOT) return available;
  const size = unitsPer(format, p);
  if (!size) throw sellMoreError('PACKAGING_REQUIRED');
  const units = amount * size;
  if (!Number.isSafeInteger(units) || units < 1) throw sellMoreError('INVALID_QUANTITY');
  return units;
}

/** Decimal arithmetic, never floats: 9,600 × 0.250 kg is exactly 2,400 kg. */
export function weightKg(units: number, netWeightKg: Prisma.Decimal | null): Prisma.Decimal | null {
  return netWeightKg === null ? null : new Prisma.Decimal(netWeightKg).mul(units);
}

export function kgNumber(kg: Prisma.Decimal | null): number | null {
  return kg === null ? null : Number(kg.toDecimalPlaces(3).toString());
}

/** "12 per carton · 40 cartons per pallet" (M02). */
export function packagingLabel(p: Packaging): string | null {
  if (!p.unitsPerCarton) return null;
  return [`${nf.format(p.unitsPerCarton)} per carton`, ...(p.cartonsPerPallet ? [`${nf.format(p.cartonsPerPallet)} cartons per pallet`] : [])].join(' · ');
}

/** "l 2391" = "L2391" (R-SM-INV-05). */
export function batchKey(batchNumber: string): string {
  return batchNumber.replace(/\s+/g, '').toUpperCase();
}

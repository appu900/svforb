/**
 * Integer money arithmetic. No floats: every amount is an integer number of minor units and every
 * rate is in basis points, so a result is an exact fraction we round once.
 */

export const BPS = 10_000;

function assertSafeInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer, got ${value}`);
  }
}

/** numerator / denominator rounded half away from zero (half-up for the positive amounts money uses). */
export function roundHalfUp(numerator: number, denominator: number): number {
  assertSafeInteger('numerator', numerator);
  assertSafeInteger('denominator', denominator);
  if (denominator <= 0) throw new RangeError('denominator must be positive');
  if (!Number.isSafeInteger(numerator * 2 + denominator)) {
    throw new RangeError('amount too large for exact rounding');
  }
  const sign = numerator < 0 ? -1 : 1;
  const abs = Math.abs(numerator);
  return sign * Math.floor((2 * abs + denominator) / (2 * denominator));
}

export function assertMinor(name: string, value: number): void {
  assertSafeInteger(name, value);
}

export function assertBps(name: string, value: number): void {
  assertSafeInteger(name, value);
  if (value < 0 || value > BPS) throw new RangeError(`${name} must be between 0 and ${BPS} bps, got ${value}`);
}

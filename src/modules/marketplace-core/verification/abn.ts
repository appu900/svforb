/** Australian Business Number checks (R-ACT-03). Format + checksum only; live ABR lookup is AbnLookupProvider. */

const WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** Strips spaces; returns null for anything that is not 11 digits. */
export function normaliseAbn(input: string): string | null {
  const digits = input.replace(/\s+/g, '');
  return /^\d{11}$/.test(digits) ? digits : null;
}

/**
 * ATO algorithm: subtract 1 from the first digit, multiply each digit by its weight,
 * and the sum must be divisible by 89.
 */
export function isValidAbn(input: string): boolean {
  const abn = normaliseAbn(input);
  if (!abn) return false;
  const digits = abn.split('').map(Number);
  digits[0] -= 1;
  const sum = digits.reduce((total, digit, i) => total + digit * WEIGHTS[i], 0);
  return sum % 89 === 0;
}

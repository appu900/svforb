import { Transform } from 'class-transformer';

/**
 * Country codes whose national numbers start with a trunk 0 that must be dropped
 * after the code: `+61 0412 228 301` is not dialable, `+61 412 228 301` is.
 */
const TRUNK_ZERO_CODES = ['61', '64', '44', '91'];

/**
 * Tidies a phone number before it is saved. `+610412228301` → `+61412228301`;
 * international numbers lose their spaces. A local number such as `0412 228 301`
 * is kept as typed (that is a valid Australian number). Blank stays blank.
 */
export function normalizePhone<T>(value: T): T | string {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith('+')) return trimmed;
  let digits = trimmed.replace(/\D/g, '');
  const code = TRUNK_ZERO_CODES.find((c) => digits.startsWith(`${c}0`));
  if (code) digits = code + digits.slice(code.length).replace(/^0+/, '');
  return digits ? `+${digits}` : trimmed;
}

/** DTO decorator: runs {@link normalizePhone} on the incoming value. */
export const NormalizePhone = () => Transform(({ value }) => normalizePhone(value));

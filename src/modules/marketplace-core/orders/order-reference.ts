import { randomBytes } from 'crypto';

/** Crockford base32: no I, L, O, U (R-ORD-11). */
export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ORDER_REFERENCE = /^SV-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{6}$/;

/** `SV-` + 6 random Crockford chars (30 bits). Not a redemption credential (brief §10): codes are separate. */
export function generateOrderReference(bytes: (n: number) => Buffer = randomBytes): string {
  const n = bytes(4).readUInt32BE(0) >>> 2; // 30 bits
  let out = '';
  for (let i = 5; i >= 0; i--) out += CROCKFORD[(n >>> (i * 5)) & 31];
  return `SV-${out}`;
}

/** Staff lists: `#` + last 4 (`SV-7K4D2Q` → `#4D2Q`). */
export function shortRef(reference: string): string {
  return `#${reference.slice(-4)}`;
}

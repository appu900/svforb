import { sellMoreError } from '../sell-more.errors';

const EMAIL = /[^\s@]+\s*(?:@|\(at\)|\[at\])\s*[^\s@]+\s*(?:\.|\(dot\)|\[dot\])\s*[a-z]{2,}/i;
const EMAIL_WORDS = /\b[\w.-]+\s+at\s+[\w-]+\s+dot\s+[a-z]{2,}/i;
const WEB = /https?:\/\/|\bwww\.|\b[a-z0-9-]{2,}\.(?:com|net|org|biz|info|shop|store|app|io|co|au|nz|uk)\b/i;
/** Dates are the usual long number in a message; taken out before looking for phone numbers. */
const DATES = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g;
const PHONE = /(?:\+|\(?\d)[\d\s().-]{6,}\d/g;

/** A phone number, email or web address (R-SM-BUY-11). */
export function hasContactDetails(text: string): boolean {
  if (EMAIL.test(text) || EMAIL_WORDS.test(text) || WEB.test(text)) return true;
  for (const m of text.replace(DATES, ' ').match(PHONE) ?? []) {
    const digits = m.replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15) return true;
  }
  return false;
}

/** Trimmed text, or null when empty. Refuses contact details unless `allowContact` (after an order is confirmed). */
export function cleanText(value: string | null | undefined, options: { allowContact?: boolean } = {}): string | null {
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  const text = (value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!text) return null;
  if (!options.allowContact && hasContactDetails(text)) throw sellMoreError('CONTACT_IN_TEXT');
  return text;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Does the text give away one of these names? Short names (under 4 letters) are left out: they match ordinary words. */
export function mentionsName(text: string | null | undefined, names: readonly (string | null | undefined)[]): boolean {
  const haystack = ` ${plain(text ?? '')} `;
  return names.some((n) => {
    const needle = plain(n ?? '').replace(/\b(pty|ltd|limited|inc|co)\b/g, ' ').replace(/\s+/g, ' ').trim();
    return needle.length >= 4 && haystack.includes(` ${needle} `);
  });
}

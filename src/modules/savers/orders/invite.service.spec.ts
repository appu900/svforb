import { createHash } from 'crypto';
import { hashInviteToken, inviteExpiresAt, newInviteToken } from './invite.service';

describe('invite helpers (S10a, R-GFT-01)', () => {
  it('tokens are 32 random bytes as base64url (43 chars) and never repeat', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => newInviteToken()));
    expect(tokens.size).toBe(200);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from([...tokens][0], 'base64url')).toHaveLength(32);
  });

  it('stores only the SHA-256 hex of the token', () => {
    const token = newInviteToken();
    expect(hashInviteToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashInviteToken(token)).not.toContain(token);
  });

  it('expires at collectionEnd + the order’s no-show grace', () => {
    const collectionEnd = new Date('2026-11-30T06:00:00Z');
    expect(inviteExpiresAt({ collectionEnd, noShowGraceMinutes: 30 }).toISOString()).toBe('2026-11-30T06:30:00.000Z');
    expect(inviteExpiresAt({ collectionEnd, noShowGraceMinutes: 0 })).toEqual(collectionEnd);
  });
});

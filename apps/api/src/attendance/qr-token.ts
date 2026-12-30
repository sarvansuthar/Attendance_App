import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const QR_TOKEN_LIFETIME_MS = 5_000;

export interface StoredQrToken {
  /** SHA-256 digest of the token; the raw token must not be persisted. */
  digest: string;
  expiresAt: Date;
}

export interface IssuedQrToken {
  /** Send this value only to the authorized QR display. */
  token: string;
  stored: StoredQrToken;
}

function digestToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Derive the lookup key without storing or logging the bearer token. */
export function qrTokenDigest(token: string): string | null {
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? digestToken(token).toString('hex') : null;
}

/** Create an opaque token; persist the digest, expiry and owning session together. */
export function issueQrToken(now: Date = new Date()): IssuedQrToken {
  if (!Number.isFinite(now.getTime())) throw new TypeError('Invalid issuance time');
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    stored: {
      digest: digestToken(token).toString('hex'),
      expiresAt: new Date(now.getTime() + QR_TOKEN_LIFETIME_MS),
    },
  };
}

/**
 * Check the token value and expiry. The caller must additionally verify the
 * owning session, its active status, and the student's identity, and perform
 * any attendance write atomically. `now` must come from the server clock.
 */
export function isQrTokenValid(
  token: string,
  stored: StoredQrToken,
  now: Date = new Date(),
): boolean {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !/^[a-f0-9]{64}$/.test(stored.digest)) return false;
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(stored.expiresAt.getTime())) return false;
  if (now.getTime() >= stored.expiresAt.getTime()) return false;
  return timingSafeEqual(digestToken(token), Buffer.from(stored.digest, 'hex'));
}

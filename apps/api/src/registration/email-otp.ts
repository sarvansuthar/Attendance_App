import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

export interface IssuedEmailOtp {
  challengeId: string;
  /** Deliver over the configured email channel; do not log or persist. */
  code: string;
  /** Persist this keyed digest, not the code. */
  digest: string;
}

function validateSecret(secret: Buffer) {
  if (secret.length < 32) throw new Error('OTP secret must contain at least 32 bytes');
}

function keyedDigest(uid: string, challengeId: string, code: string, secret: Buffer): Buffer {
  // Length-prefix each value to avoid ambiguity when combining fields.
  const hmac = createHmac('sha256', secret);
  for (const value of [uid, challengeId, code]) {
    const bytes = Buffer.from(value, 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    hmac.update(length).update(bytes);
  }
  return hmac.digest();
}

/** Issue an OTP for one Firebase identity; expiry and attempt limits are enforced by the caller. */
export function issueEmailOtp(uid: string, secret: Buffer, digits: number): IssuedEmailOtp {
  validateSecret(secret);
  if (!uid || !Number.isInteger(digits) || digits < 6 || digits > 8) throw new Error('Invalid OTP parameters');
  const challengeId = randomUUID();
  const code = randomInt(0, 10 ** digits).toString().padStart(digits, '0');
  return { challengeId, code, digest: keyedDigest(uid, challengeId, code, secret).toString('hex') };
}

/** This verifies only the code; the caller must also enforce expiry, attempts and single use. */
export function verifyEmailOtp(uid: string, challengeId: string, code: string, digest: string, secret: Buffer, digits: number): boolean {
  validateSecret(secret);
  if (!uid || !challengeId || !Number.isInteger(digits) || digits < 6 || digits > 8) return false;
  if (code.length !== digits || !/^\d+$/.test(code) || !/^[a-f0-9]{64}$/.test(digest)) return false;
  return timingSafeEqual(keyedDigest(uid, challengeId, code, secret), Buffer.from(digest, 'hex'));
}

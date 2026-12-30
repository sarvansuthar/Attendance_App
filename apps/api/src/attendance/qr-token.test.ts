import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issueQrToken, isQrTokenValid, QR_TOKEN_LIFETIME_MS } from './qr-token.js';

test('issued token validates until, but not at, the five-second deadline', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const issued = issueQrToken(now);
  assert.equal(issued.stored.expiresAt.getTime(), now.getTime() + QR_TOKEN_LIFETIME_MS);
  assert.equal(isQrTokenValid(issued.token, issued.stored, now), true);
  assert.equal(isQrTokenValid(issued.token, issued.stored, new Date(now.getTime() + 4_999)), true);
  assert.equal(isQrTokenValid(issued.token, issued.stored, new Date(now.getTime() + 5_000)), false);
});

test('different, malformed and corrupted tokens are rejected', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const first = issueQrToken(now);
  const second = issueQrToken(now);
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.stored.digest, first.token);
  assert.equal(isQrTokenValid(second.token, first.stored, now), false);
  assert.equal(isQrTokenValid('invalid', first.stored, now), false);
  assert.equal(isQrTokenValid(first.token, { ...first.stored, digest: 'broken' }, now), false);
});

test('invalid clocks and expiry dates are rejected', () => {
  const issued = issueQrToken(new Date('2026-01-01T00:00:00Z'));
  assert.throws(() => issueQrToken(new Date(NaN)), TypeError);
  assert.equal(isQrTokenValid(issued.token, issued.stored, new Date(NaN)), false);
  assert.equal(isQrTokenValid(issued.token, { ...issued.stored, expiresAt: new Date(NaN) }), false);
});

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { issueEmailOtp, verifyEmailOtp } from './email-otp.js';

test('numeric OTPs are bound to the identity and challenge', () => {
  const secret = randomBytes(32);
  const issued = issueEmailOtp('student-uid', secret, 6);
  assert.match(issued.code, /^\d{6}$/);
  assert.notEqual(issued.code, issued.digest);
  assert.equal(verifyEmailOtp('student-uid', issued.challengeId, issued.code, issued.digest, secret, 6), true);
  assert.equal(verifyEmailOtp('other-uid', issued.challengeId, issued.code, issued.digest, secret, 6), false);
  assert.equal(verifyEmailOtp('student-uid', 'other-challenge', issued.code, issued.digest, secret, 6), false);
  assert.equal(verifyEmailOtp('student-uid', issued.challengeId, '00000x', issued.digest, secret, 6), false);
});

test('OTP helpers reject weak secrets and invalid lengths', () => {
  assert.throws(() => issueEmailOtp('student', Buffer.alloc(12), 6));
  assert.throws(() => issueEmailOtp('student', randomBytes(32), 4));
  assert.equal(verifyEmailOtp('student', 'challenge', '123456', 'bad', randomBytes(32), 6), false);
});

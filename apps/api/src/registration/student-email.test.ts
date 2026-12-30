import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasAllowedStudentEmailDomain } from './student-email.js';

test('accepts the specified domain, ignoring domain case', () => {
  assert.equal(hasAllowedStudentEmailDomain('student@iitrpr.ac.in'), true);
  assert.equal(hasAllowedStudentEmailDomain('student@IITRPR.AC.IN'), true);
});

test('rejects other domains, subdomains and ambiguous addresses', () => {
  for (const email of [
    'student@example.com',
    'student@sub.iitrpr.ac.in',
    'student@iitrpr.ac.in.example.com',
    '@iitrpr.ac.in',
    'student@@iitrpr.ac.in',
    ' student@iitrpr.ac.in',
    'student @iitrpr.ac.in',
  ]) {
    assert.equal(hasAllowedStudentEmailDomain(email), false, email);
  }
});

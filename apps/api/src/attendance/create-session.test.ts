import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidAttendanceDateError, parseAttendanceDate } from './create-session.js';

test('accepts today and earlier dates using the configured academic timezone', () => {
  const now = new Date('2026-01-01T20:00:00Z'); // January 2 in India
  assert.equal(parseAttendanceDate('2026-01-02', now, 'Asia/Kolkata').toISOString(), '2026-01-02T00:00:00.000Z');
  assert.equal(parseAttendanceDate('2025-12-31', now, 'Asia/Kolkata').toISOString(), '2025-12-31T00:00:00.000Z');
  assert.throws(() => parseAttendanceDate('2026-01-02', now, 'UTC'), InvalidAttendanceDateError);
});

test('rejects invalid and future calendar dates', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  for (const date of ['2026-01-02', '2026-02-30', '2026-13-01', '01-01-2026']) {
    assert.throws(() => parseAttendanceDate(date, now, 'UTC'), InvalidAttendanceDateError);
  }
});

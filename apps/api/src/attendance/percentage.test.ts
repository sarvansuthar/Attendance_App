import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attendancePercentage } from './percentage.js';

test('calculates percentages using published present and session counts', () => {
  assert.equal(attendancePercentage(3, 4), 75);
  assert.equal(attendancePercentage(0, 4), 0);
  assert.equal(attendancePercentage(4, 4), 100);
});

test('returns no percentage when there are no published sessions', () => {
  assert.equal(attendancePercentage(0, 0), null);
});

test('rejects invalid or inconsistent counts', () => {
  for (const [present, sessions] of [[-1, 3], [2, 1], [0, -1]]) {
    assert.throws(() => attendancePercentage(present!, sessions!), RangeError);
  }
  for (const [present, sessions] of [[1.5, 3], [0, Infinity], [NaN, 1]]) {
    assert.throws(() => attendancePercentage(present!, sessions!), TypeError);
  }
});

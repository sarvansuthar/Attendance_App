/**
 * Calculate attendance from already-filtered published records and sessions.
 * The caller is responsible for selecting the correct course, student, and
 * registration-time range once the historical-session rule is confirmed.
 * Returns null when there are no published sessions (percentage undefined).
 */
export function attendancePercentage(presentCount: number, sessionCount: number): number | null {
  if (!Number.isSafeInteger(presentCount) || !Number.isSafeInteger(sessionCount)) {
    throw new TypeError('Attendance counts must be safe integers');
  }
  if (presentCount < 0 || sessionCount < 0 || presentCount > sessionCount) {
    throw new RangeError('Attendance counts are inconsistent');
  }
  return sessionCount === 0 ? null : (presentCount / sessionCount) * 100;
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { AttendanceAlreadyMarkedError, InvalidAttendanceQrError, LOGOUT_RESTRICTION_MS, markAttendance } from './mark-attendance.js';
import { issueQrToken } from './qr-token.js';

const base = new Date('2026-01-01T10:00:00Z');
type TestState = { active: boolean; marked: boolean; logoutBlockedUntil: Date | null };

// This double exercises business logic; database locks and constraints still
// require integration tests against PostgreSQL.
function database(initial: TestState, issued: ReturnType<typeof issueQrToken>) {
  let state = structuredClone(initial);
  const prisma = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>) {
      const draft = structuredClone(state);
      const result = await fn({
        qrToken: {
          async findUnique(args: { where: { digest: string } }) {
            return args.where.digest === issued.stored.digest ? { sessionId: 'session', ...issued.stored } : null;
          },
        },
        attendanceSession: { async updateMany() { return { count: draft.active ? 1 : 0 }; } },
        sessionAttendance: {
          async findUnique() { return draft.marked ? { id: 'existing' } : null; },
          async create() { draft.marked = true; },
        },
        student: {
          async update(args: { data: { logoutBlockedUntil?: Date } }) {
            if (args.data.logoutBlockedUntil) draft.logoutBlockedUntil = args.data.logoutBlockedUntil;
            return { logoutBlockedUntil: draft.logoutBlockedUntil };
          },
        },
        deviceSession: { async findFirst() { return { id: 'device' }; } },
      });
      state = draft;
      return result;
    },
  } as unknown as PrismaClient;
  return { prisma, state: () => state };
}

test('marks attendance and persists a 15-minute logout restriction', async () => {
  const qr = issueQrToken(base);
  const db = database({ active: true, marked: false, logoutBlockedUntil: null }, qr);
  const markedAt = new Date(base.getTime() + 1_000);
  const result = await markAttendance(db.prisma, 'student', 'device', qr.token, () => markedAt);
  assert.equal(db.state().marked, true);
  assert.equal(result.logoutBlockedUntil.getTime(), markedAt.getTime() + LOGOUT_RESTRICTION_MS);
  assert.equal(db.state().logoutBlockedUntil?.getTime(), result.logoutBlockedUntil.getTime());
});

test('preserves a later logout deadline and rejects duplicate attendance', async () => {
  const qr = issueQrToken(base);
  const later = new Date(base.getTime() + 30 * 60_000);
  const db = database({ active: true, marked: false, logoutBlockedUntil: later }, qr);
  assert.equal((await markAttendance(db.prisma, 'student', 'device', qr.token, () => base)).logoutBlockedUntil.getTime(), later.getTime());
  await assert.rejects(markAttendance(db.prisma, 'student', 'device', qr.token, () => base), AttendanceAlreadyMarkedError);
  assert.equal(db.state().logoutBlockedUntil?.getTime(), later.getTime());
});

test('rejects expired QR codes and stopped sessions without recording attendance', async () => {
  const qr = issueQrToken(base);
  const expired = database({ active: true, marked: false, logoutBlockedUntil: null }, qr);
  await assert.rejects(markAttendance(expired.prisma, 'student', 'device', qr.token, () => new Date(base.getTime() + 5_000)), InvalidAttendanceQrError);
  const stopped = database({ active: false, marked: false, logoutBlockedUntil: null }, qr);
  await assert.rejects(markAttendance(stopped.prisma, 'student', 'device', qr.token, () => base), InvalidAttendanceQrError);
  assert.equal(expired.state().marked, false);
  assert.equal(stopped.state().marked, false);
});

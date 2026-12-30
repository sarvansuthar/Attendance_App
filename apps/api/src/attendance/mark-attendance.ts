import type { PrismaClient } from '@prisma/client';
import { isQrTokenValid, qrTokenDigest } from './qr-token.js';
import { StudentSessionError } from '../student/device-session.js';

export const LOGOUT_RESTRICTION_MS = 15 * 60 * 1_000;

export class InvalidAttendanceQrError extends Error {
  constructor() {
    super('The attendance QR code is invalid or expired');
    this.name = 'InvalidAttendanceQrError';
  }
}

export class AttendanceAlreadyMarkedError extends Error {
  constructor() {
    super('Attendance has already been marked for this session');
    this.name = 'AttendanceAlreadyMarkedError';
  }
}

/**
 * Record a student's scan and update the logout deadline in one transaction.
 * The caller must first verify the Firebase identity and active device session,
 * resolve that identity to studentId, and enforce rate limits. `clock` is a
 * server-side test seam and must never be supplied by a client.
 */
export async function markAttendance(
  prisma: PrismaClient,
  studentId: string,
  deviceSessionId: string,
  token: string,
  clock: () => Date = () => new Date(),
) {
  const digest = qrTokenDigest(token);
  if (!digest) throw new InvalidAttendanceQrError();

  return prisma.$transaction(async (tx) => {
    const qr = await tx.qrToken.findUnique({ where: { digest } });
    if (!qr) throw new InvalidAttendanceQrError();

    // All writers of pending attendance must lock the session row first.
    // This serializes scans with stopping, deletion, corrections and publish.
    const active = await tx.attendanceSession.updateMany({
      where: { id: qr.sessionId, status: 'ACTIVE' },
      data: { updatedAt: new Date() },
    });
    if (!active.count) throw new InvalidAttendanceQrError();

    const markedAt = clock();
    if (!isQrTokenValid(token, qr, markedAt)) throw new InvalidAttendanceQrError();
    const existing = await tx.sessionAttendance.findUnique({
      where: { sessionId_studentId: { sessionId: qr.sessionId, studentId } },
      select: { id: true },
    });
    if (existing) throw new AttendanceAlreadyMarkedError();

    // Lock the student before checking the device. Logout takes the same lock,
    // so it cannot revoke a device between authorization and the scan write.
    const student = await tx.student.update({ where: { id: studentId }, data: { updatedAt: markedAt }, select: { logoutBlockedUntil: true } });
    const device = await tx.deviceSession.findFirst({ where: { id: deviceSessionId, studentId, revokedAt: null }, select: { id: true } });
    if (!device) throw new StudentSessionError();
    await tx.sessionAttendance.create({ data: { sessionId: qr.sessionId, studentId, markedAt } });
    const proposedDeadline = new Date(markedAt.getTime() + LOGOUT_RESTRICTION_MS);
    const logoutBlockedUntil = student.logoutBlockedUntil && student.logoutBlockedUntil > proposedDeadline
      ? student.logoutBlockedUntil : proposedDeadline;
    await tx.student.update({ where: { id: studentId }, data: { logoutBlockedUntil } });
    return { sessionId: qr.sessionId, markedAt, logoutBlockedUntil };
  });
}

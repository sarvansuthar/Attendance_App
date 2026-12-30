import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

export class StudentSessionError extends Error {
  constructor() { super('Student session is invalid'); this.name = 'StudentSessionError'; }
}

export class StudentNotRegisteredError extends Error {
  constructor() { super('Student registration is required'); this.name = 'StudentNotRegisteredError'; }
}

export class LogoutRestrictedError extends Error {
  readonly until: Date;
  constructor(until: Date) {
    super('Logout is temporarily restricted after attendance');
    this.name = 'LogoutRestrictedError';
    this.until = until;
  }
}

function digestToken(token: string): string | null {
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? createHash('sha256').update(token).digest('hex') : null;
}

/** The Firebase identity must already have been verified by the caller. */
export async function createDeviceSession(prisma: PrismaClient, firebaseUid: string, deviceId: string) {
  const token = randomBytes(32).toString('base64url');
  return prisma.$transaction(async (tx) => {
    const student = await tx.student.findUnique({ where: { firebaseUid }, select: { id: true } });
    if (!student) throw new StudentNotRegisteredError();
    // Serialize device classification for simultaneous logins on one account.
    await tx.student.update({ where: { id: student.id }, data: { updatedAt: new Date() } });
    const known = await tx.deviceSession.findFirst({ where: { studentId: student.id, deviceId }, select: { id: true } });
    const previous = known ? null : await tx.deviceSession.findFirst({ where: { studentId: student.id }, select: { id: true } });
    const newDevice = !known && Boolean(previous);
    await tx.deviceSession.create({ data: { studentId: student.id, deviceId, tokenDigest: digestToken(token)!, newDevice } });
    return { token, newDevice };
  });
}

export async function findDeviceSession(prisma: PrismaClient, firebaseUid: string, token: string) {
  const digest = digestToken(token);
  if (!digest) throw new StudentSessionError();
  const session = await prisma.deviceSession.findUnique({
    where: { tokenDigest: digest },
    select: { id: true, studentId: true, revokedAt: true, student: { select: { firebaseUid: true } } },
  });
  if (!session || session.revokedAt || session.student.firebaseUid !== firebaseUid) throw new StudentSessionError();
  return { id: session.id, studentId: session.studentId };
}

/** Serialize logout with scans by locking the student row before revoking the device. */
export async function logoutDevice(prisma: PrismaClient, studentId: string, deviceSessionId: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const unlocked = await tx.student.updateMany({
      where: { id: studentId, OR: [{ logoutBlockedUntil: null }, { logoutBlockedUntil: { lte: now } }] },
      data: { updatedAt: now },
    });
    if (!unlocked.count) {
      const student = await tx.student.findUnique({ where: { id: studentId }, select: { logoutBlockedUntil: true } });
      if (student?.logoutBlockedUntil && student.logoutBlockedUntil > now) throw new LogoutRestrictedError(student.logoutBlockedUntil);
      throw new StudentSessionError();
    }
    const revoked = await tx.deviceSession.updateMany({ where: { id: deviceSessionId, studentId, revokedAt: null }, data: { revokedAt: now } });
    if (!revoked.count) throw new StudentSessionError();
  });
}

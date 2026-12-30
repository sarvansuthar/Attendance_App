import type { PrismaClient } from '@prisma/client';

export class AttendanceSessionNotFoundError extends Error {
  constructor() {
    super('Attendance session not found');
    this.name = 'AttendanceSessionNotFoundError';
  }
}

export class AttendanceSessionNotStoppedError extends Error {
  constructor() {
    super('Only a stopped attendance session can be published');
    this.name = 'AttendanceSessionNotStoppedError';
  }
}

export type PublishResult = 'published' | 'already-published';

/**
 * Publish present records atomically with the session status and audit entry.
 * The caller must authenticate and authorize the administrator first. Every
 * future writer of pending attendance must lock/check the session row in its
 * own transaction before changing records, to serialize with publication.
 */
export async function publishAttendance(
  prisma: PrismaClient,
  sessionId: string,
  adminId: string,
  now: Date = new Date(),
): Promise<PublishResult> {
  if (!Number.isFinite(now.getTime())) throw new TypeError('Invalid publication time');

  return prisma.$transaction(async (tx) => {
    // The conditional update locks the session row and prevents two requests
    // from both publishing it. All following writes share this transaction.
    const claimed = await tx.attendanceSession.updateMany({
      where: { id: sessionId, status: 'STOPPED' },
      data: { status: 'PUBLISHED', publishedAt: now },
    });

    if (claimed.count === 0) {
      const session = await tx.attendanceSession.findUnique({
        where: { id: sessionId },
        select: { status: true },
      });
      if (!session) throw new AttendanceSessionNotFoundError();
      if (session.status === 'PUBLISHED') return 'already-published';
      throw new AttendanceSessionNotStoppedError();
    }

    const present = await tx.sessionAttendance.findMany({
      where: { sessionId },
      select: { studentId: true, markedAt: true },
    });
    // Bound query size for large sessions while remaining in one transaction.
    for (let offset = 0; offset < present.length; offset += 1_000) {
      await tx.masterAttendance.createMany({
        data: present.slice(offset, offset + 1_000).map((entry) => ({
          sessionId,
          studentId: entry.studentId,
          markedAt: entry.markedAt,
          publishedAt: now,
        })),
      });
    }

    await tx.auditLog.create({
      data: {
        adminId,
        action: 'SESSION_PUBLISHED',
        targetId: sessionId,
        details: { presentCount: present.length },
      },
    });
    return 'published';
  });
}

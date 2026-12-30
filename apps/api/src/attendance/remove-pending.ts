import type { PrismaClient } from '@prisma/client';
import { AttendanceSessionNotFoundError } from './publish.js';

export class SessionCannotBeCorrectedError extends Error {
  constructor() { super('Published or deleted sessions cannot be corrected'); this.name = 'SessionCannotBeCorrectedError'; }
}

/** Caller must authenticate and authorize the administrator first. */
export async function removePendingAttendance(prisma: PrismaClient, sessionId: string, studentId: string, adminId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Every pending-attendance writer locks this row before changing entries.
    const writable = await tx.attendanceSession.updateMany({
      where: { id: sessionId, status: { in: ['CREATED', 'ACTIVE', 'STOPPED'] } },
      data: { updatedAt: new Date() },
    });
    if (!writable.count) {
      const session = await tx.attendanceSession.findUnique({ where: { id: sessionId }, select: { id: true } });
      if (!session) throw new AttendanceSessionNotFoundError();
      throw new SessionCannotBeCorrectedError();
    }
    const removed = await tx.sessionAttendance.deleteMany({ where: { sessionId, studentId } });
    await tx.auditLog.create({ data: { adminId, action: 'ATTENDANCE_REMOVED', targetId: sessionId, details: { studentId, removed: removed.count > 0 } } });
    return removed.count > 0;
  });
}

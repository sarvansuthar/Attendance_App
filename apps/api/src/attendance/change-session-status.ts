import type { PrismaClient } from '@prisma/client';
import { AttendanceSessionNotFoundError } from './publish.js';
import { InvalidSessionTransitionError, type SessionStatus } from './session.js';

export type ManagedSessionAction = 'start' | 'stop' | 'delete';

/** Caller must authenticate and authorize the admin before invoking this. */
export async function changeSessionStatus(
  prisma: PrismaClient,
  sessionId: string,
  adminId: string,
  action: ManagedSessionAction,
  now: Date = new Date(),
): Promise<SessionStatus> {
  if (!Number.isFinite(now.getTime())) throw new TypeError('Invalid transition time');

  return prisma.$transaction(async (tx) => {
    const rules = {
      start: { from: ['CREATED'] as SessionStatus[], to: 'ACTIVE' as const, audit: 'SESSION_STARTED' },
      stop: { from: ['ACTIVE'] as SessionStatus[], to: 'STOPPED' as const, audit: 'SESSION_STOPPED' },
      delete: { from: ['CREATED', 'ACTIVE', 'STOPPED'] as SessionStatus[], to: 'DELETED' as const, audit: 'SESSION_DELETED' },
    };
    const rule = rules[action];
    const changed = await tx.attendanceSession.updateMany({
      where: { id: sessionId, status: { in: rule.from } },
      data: {
        status: rule.to,
        ...(action === 'start' ? { startedAt: now } : {}),
        ...(action === 'stop' ? { endedAt: now } : {}),
      },
    });
    if (changed.count === 0) {
      const session = await tx.attendanceSession.findUnique({ where: { id: sessionId }, select: { status: true } });
      if (!session) throw new AttendanceSessionNotFoundError();
      throw new InvalidSessionTransitionError(session.status, action);
    }
    await tx.auditLog.create({ data: { adminId, action: rule.audit, targetId: sessionId } });
    return rule.to;
  });
}

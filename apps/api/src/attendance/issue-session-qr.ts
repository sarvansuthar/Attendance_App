import type { PrismaClient } from '@prisma/client';
import { AttendanceSessionNotFoundError } from './publish.js';
import { issueQrToken } from './qr-token.js';

export class AttendanceSessionNotActiveError extends Error {
  constructor() {
    super('QR tokens can only be issued for active sessions');
    this.name = 'AttendanceSessionNotActiveError';
  }
}

/** Caller must authenticate and authorize the administrator first. */
export async function issueSessionQr(prisma: PrismaClient, sessionId: string) {
  return prisma.$transaction(async (tx) => {
    // Lock the session row so stopping/deleting cannot race token issuance.
    const active = await tx.attendanceSession.updateMany({
      where: { id: sessionId, status: 'ACTIVE' },
      data: { updatedAt: new Date() },
    });
    if (!active.count) {
      const session = await tx.attendanceSession.findUnique({ where: { id: sessionId }, select: { id: true } });
      if (!session) throw new AttendanceSessionNotFoundError();
      throw new AttendanceSessionNotActiveError();
    }
    const issued = issueQrToken();
    await tx.qrToken.create({ data: { sessionId, ...issued.stored } });
    return { token: issued.token, expiresAt: issued.stored.expiresAt };
  });
}

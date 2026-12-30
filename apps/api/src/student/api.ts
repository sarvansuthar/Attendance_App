import type { PrismaClient } from '@prisma/client';
import type { ApiDependencies } from '../http/app.js';
import { markAttendance } from '../attendance/mark-attendance.js';
import { createDeviceSession, findDeviceSession, logoutDevice, StudentSessionError } from './device-session.js';

export function createStudentApi(prisma: PrismaClient): NonNullable<ApiDependencies['student']> {
  return {
    openSession(uid, deviceId) { return createDeviceSession(prisma, uid, deviceId); },
    resolveSession(uid, token) { return findDeviceSession(prisma, uid, token); },
    async profile(studentId) {
      const student = await prisma.student.findUnique({
        where: { id: studentId }, select: { id: true, name: true, email: true, whatsappNumber: true, logoutBlockedUntil: true },
      });
      if (!student) throw new StudentSessionError();
      return student;
    },
    history(studentId) {
      return prisma.masterAttendance.findMany({
        where: { studentId, session: { status: 'PUBLISHED' } },
        select: { id: true, markedAt: true, session: { select: { id: true, attendanceDate: true, course: { select: { id: true, name: true } } } } },
        orderBy: [{ session: { attendanceDate: 'desc' } }, { id: 'asc' }],
      });
    },
    mark(studentId, deviceSessionId, token) { return markAttendance(prisma, studentId, deviceSessionId, token); },
    logout(studentId, deviceSessionId) { return logoutDevice(prisma, studentId, deviceSessionId); },
  };
}

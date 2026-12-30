import type { PrismaClient } from '@prisma/client';
import { publishAttendance } from '../attendance/publish.js';
import { changeSessionStatus } from '../attendance/change-session-status.js';
import { CourseNotFoundError, createAttendanceSession } from '../attendance/create-session.js';
import { issueSessionQr } from '../attendance/issue-session-qr.js';
import { attendanceReport } from '../reports/attendance-report.js';
import { excelAttendanceReport, pdfAttendanceReport } from '../reports/export.js';
import { removePendingAttendance } from '../attendance/remove-pending.js';
import type { ApiDependencies } from './app.js';

/** The verifier must be backed by Firebase Admin with revocation checks. */
export function createPrismaDependencies(
  prisma: PrismaClient,
  verifyIdToken: ApiDependencies['verifyIdToken'],
  attendanceTimeZone: string,
): ApiDependencies {
  // Fail during setup, not while handling a request, for an invalid time zone.
  new Intl.DateTimeFormat('en-GB', { timeZone: attendanceTimeZone });
  return {
    verifyIdToken,
    async findAdminId(firebaseUid) {
      const admin = await prisma.admin.findUnique({ where: { firebaseUid }, select: { id: true } });
      return admin?.id ?? null;
    },
    listCourses() {
      return prisma.course.findMany({ orderBy: { name: 'asc' } });
    },
    findCourse(courseId) {
      return prisma.course.findUnique({ where: { id: courseId } });
    },
    createCourse(name, adminId) {
      return prisma.$transaction(async (tx) => {
        const course = await tx.course.create({ data: { name } });
        await tx.auditLog.create({
          data: { adminId, action: 'COURSE_CREATED', targetId: course.id, details: { name } },
        });
        return course;
      });
    },
    updateCourse(courseId, changes, adminId) {
      return prisma.$transaction(async (tx) => {
        const changed = await tx.course.updateMany({ where: { id: courseId }, data: changes });
        if (!changed.count) throw new CourseNotFoundError();
        const course = await tx.course.findUniqueOrThrow({ where: { id: courseId } });
        await tx.auditLog.create({
          data: { adminId, action: 'COURSE_UPDATED', targetId: courseId, details: { ...changes } },
        });
        return course;
      });
    },
    listSessions() {
      return prisma.attendanceSession.findMany({
        where: { status: { not: 'DELETED' } },
        include: { course: { select: { id: true, name: true } }, _count: { select: { attendance: true } } },
        orderBy: [{ attendanceDate: 'desc' }, { createdAt: 'desc' }],
      });
    },
    findSession(sessionId) {
      return prisma.attendanceSession.findFirst({
        where: { id: sessionId, status: { not: 'DELETED' } },
        include: {
          course: { select: { id: true, name: true } },
          attendance: {
            select: { markedAt: true, student: { select: { id: true, name: true, email: true } } },
            orderBy: { markedAt: 'asc' },
          },
        },
      });
    },
    searchStudents(query) {
      return prisma.student.findMany({
        where: query ? { OR: [
          { name: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
        ] } : {},
        select: { id: true, name: true, email: true, whatsappNumber: true, createdAt: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
    },
    listNewDevices() {
      return prisma.deviceSession.findMany({
        where: { newDevice: true },
        select: { id: true, deviceId: true, createdAt: true, revokedAt: true, student: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
      });
    },
    createSession(courseId, date, adminId) {
      return createAttendanceSession(prisma, courseId, date, adminId, attendanceTimeZone);
    },
    issueSessionQr(sessionId) {
      return issueSessionQr(prisma, sessionId);
    },
    attendanceReport(filters) {
      return attendanceReport(prisma, filters);
    },
    async exportAttendance(filters, format, adminId) {
      const records = await attendanceReport(prisma, filters);
      const output = format === 'xlsx' ? await excelAttendanceReport(records) : await pdfAttendanceReport(records);
      await prisma.auditLog.create({
        data: { adminId, action: 'ATTENDANCE_EXPORTED', targetId: filters.courseId ?? filters.studentId ?? null, details: { format, ...filters, recordCount: records.length } },
      });
      return output;
    },
    removePendingAttendance(sessionId, studentId, adminId) {
      return removePendingAttendance(prisma, sessionId, studentId, adminId);
    },
    publishSession(sessionId, adminId) {
      return publishAttendance(prisma, sessionId, adminId);
    },
    changeSessionStatus(sessionId, adminId, action) {
      return changeSessionStatus(prisma, sessionId, adminId, action);
    },
  };
}

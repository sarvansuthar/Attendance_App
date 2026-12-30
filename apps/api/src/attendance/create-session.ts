import type { PrismaClient } from '@prisma/client';

export class InvalidAttendanceDateError extends Error {
  constructor() {
    super('Attendance date must be a valid date no later than today');
    this.name = 'InvalidAttendanceDateError';
  }
}

export class CourseNotFoundError extends Error {
  constructor() {
    super('Course not found');
    this.name = 'CourseNotFoundError';
  }
}

function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Interpret YYYY-MM-DD as a calendar date, not a client timestamp. */
export function parseAttendanceDate(input: string, now: Date, timeZone: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || !Number.isFinite(now.getTime())) {
    throw new InvalidAttendanceDateError();
  }
  const date = new Date(`${input}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input || input > localDate(now, timeZone)) {
    throw new InvalidAttendanceDateError();
  }
  return date;
}

/** Caller must authenticate and authorize the administrator first. */
export async function createAttendanceSession(
  prisma: PrismaClient,
  courseId: string,
  date: string,
  adminId: string,
  timeZone: string,
  now: Date = new Date(),
) {
  const attendanceDate = parseAttendanceDate(date, now, timeZone);
  return prisma.$transaction(async (tx) => {
    const course = await tx.course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) throw new CourseNotFoundError();
    const session = await tx.attendanceSession.create({ data: { courseId, attendanceDate } });
    await tx.auditLog.create({
      data: { adminId, action: 'SESSION_CREATED', targetId: session.id, details: { courseId, attendanceDate: date } },
    });
    return session;
  });
}

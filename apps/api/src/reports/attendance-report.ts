import type { Prisma, PrismaClient } from '@prisma/client';

export class InvalidReportFilterError extends Error {
  constructor(message = 'Invalid attendance report filters') { super(message); this.name = 'InvalidReportFilterError'; }
}

export class ReportTooLargeError extends Error {
  constructor() { super('Too many records; narrow the report filters'); this.name = 'ReportTooLargeError'; }
}

export interface AttendanceFilters {
  courseId?: string;
  studentId?: string;
  from?: string;
  to?: string;
  order: 'asc' | 'desc';
}

export interface AttendanceReportRow {
  sessionId: string;
  course: string;
  student: string;
  email: string;
  date: string;
  markedAt: string;
  status: 'PRESENT';
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseAttendanceFilters(query: Record<string, unknown>): AttendanceFilters {
  const allowed = new Set(['courseId', 'studentId', 'from', 'to', 'order', 'status']);
  if (Object.keys(query).some((key) => !allowed.has(key))) throw new InvalidReportFilterError();
  for (const value of Object.values(query)) if (typeof value !== 'string') throw new InvalidReportFilterError();
  const { courseId, studentId, from, to, status, order } = query as Record<string, string | undefined>;
  if ((courseId && !uuid.test(courseId)) || (studentId && !uuid.test(studentId))) throw new InvalidReportFilterError();
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) throw new InvalidReportFilterError();
  if ((order && order !== 'asc' && order !== 'desc') || (status && status !== 'PRESENT')) throw new InvalidReportFilterError();
  return {
    ...(courseId ? { courseId } : {}), ...(studentId ? { studentId } : {}),
    ...(from ? { from } : {}), ...(to ? { to } : {}),
    order: order === 'asc' ? 'asc' : 'desc',
  };
}

export async function attendanceReport(prisma: PrismaClient, filters: AttendanceFilters): Promise<AttendanceReportRow[]> {
  const dateRange: Prisma.DateTimeFilter = {
    ...(filters.from ? { gte: new Date(`${filters.from}T00:00:00.000Z`) } : {}),
    ...(filters.to ? { lte: new Date(`${filters.to}T00:00:00.000Z`) } : {}),
  };
  const where: Prisma.MasterAttendanceWhereInput = {
    ...(filters.studentId ? { studentId: filters.studentId } : {}),
    session: {
      status: 'PUBLISHED',
      ...(filters.courseId ? { courseId: filters.courseId } : {}),
      ...(filters.from || filters.to ? { attendanceDate: dateRange } : {}),
    },
  };
  const records = await prisma.masterAttendance.findMany({
    where,
    select: { sessionId: true, markedAt: true, student: { select: { name: true, email: true } }, session: { select: { attendanceDate: true, course: { select: { name: true } } } } },
    orderBy: [{ session: { attendanceDate: filters.order } }, { id: 'asc' }],
    take: 10_001,
  });
  if (records.length > 10_000) throw new ReportTooLargeError();
  return records.map((record) => ({
    sessionId: record.sessionId,
    course: record.session.course.name,
    student: record.student.name,
    email: record.student.email,
    date: record.session.attendanceDate.toISOString().slice(0, 10),
    markedAt: record.markedAt.toISOString(),
    status: 'PRESENT',
  }));
}

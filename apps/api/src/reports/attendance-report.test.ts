import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { InvalidReportFilterError, parseAttendanceFilters, type AttendanceReportRow } from './attendance-report.js';
import { excelAttendanceReport, pdfAttendanceReport } from './export.js';

test('validates course, student, date, order and present-only filters', () => {
  assert.deepEqual(parseAttendanceFilters({ from: '2026-01-01', to: '2026-01-31', order: 'asc', status: 'PRESENT' }), { from: '2026-01-01', to: '2026-01-31', order: 'asc' });
  for (const invalid of [{ from: '2026-02-30' }, { from: '2026-02-01', to: '2026-01-01' }, { courseId: 'bad' }, { status: 'ABSENT' }, { order: 'up' }, { search: ['x', 'y'] }]) {
    assert.throws(() => parseAttendanceFilters(invalid), InvalidReportFilterError);
  }
});

test('Excel and PDF exports contain attendance data', async () => {
  const rows: AttendanceReportRow[] = [{ sessionId: 'session-1', course: 'Physics', student: '=Student', email: 'student@iitrpr.ac.in', date: '2026-01-01', markedAt: '2026-01-01T10:00:00.000Z', status: 'PRESENT' }];
  const bytes = await excelAttendanceReport(rows);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const sheet = workbook.getWorksheet('Attendance');
  assert.equal(sheet?.getCell('B2').value, 'Physics');
  assert.equal(sheet?.getCell('C2').value, '=Student'); // a text cell, not a formula
  const pdf = await pdfAttendanceReport(rows);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.includes(Buffer.from('%%EOF')));
});

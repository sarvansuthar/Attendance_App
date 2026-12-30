import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { AttendanceReportRow } from './attendance-report.js';

export async function excelAttendanceReport(rows: AttendanceReportRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Attendance');
  sheet.columns = [
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Course', key: 'course', width: 28 },
    { header: 'Student', key: 'student', width: 28 },
    { header: 'Email', key: 'email', width: 34 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Session ID', key: 'sessionId', width: 40 },
    { header: 'Marked at (UTC)', key: 'markedAt', width: 28 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function pdfAttendanceReport(rows: AttendanceReportRow[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ margin: 40 });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('error', reject);
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.fontSize(20).text('Attendance report');
    document.moveDown(0.5).fontSize(10).fillColor('#555555').text(`${rows.length} present record${rows.length === 1 ? '' : 's'}`);
    document.moveDown();
    if (!rows.length) document.fillColor('#222222').text('No records match the selected filters.');
    for (const row of rows) {
      document.fillColor('#172c23').fontSize(11).text(`${row.date}  ·  ${row.course}`);
      document.fillColor('#555555').fontSize(9).text(`${row.student}  ·  ${row.email}  ·  ${row.status}`);
      document.moveDown(0.7);
    }
    document.end();
  });
}

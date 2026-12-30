'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { adminApi, downloadAdminReport } from '../lib/admin-client';

type Course = { id: string; name: string };
type Student = { id: string; name: string; email: string };
type Row = { sessionId: string; course: string; student: string; email: string; date: string; status: 'PRESENT' };
const field = 'w-full rounded-xl border border-[#d8e5dc] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#4a9474]';

export function AttendanceReport({ user, courses, refreshVersion }: { user: User; courses: Course[]; refreshVersion: number }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [courseId, setCourseId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [appliedQuery, setAppliedQuery] = useState('order=desc');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (query: string) => {
    const result = await adminApi<{ attendance: Row[] }>(user, `/attendance?${query}`);
    setRows(result.attendance);
  }, [user]);
  useEffect(() => {
    let active = true;
    void Promise.all([
      adminApi<{ students: Student[] }>(user, '/students'),
      adminApi<{ attendance: Row[] }>(user, `/attendance?${appliedQuery}`),
    ]).then(([studentData, report]) => { if (active) { setStudents(studentData.students); setRows(report.attendance); } })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load attendance.'); });
    return () => { active = false; };
  }, [user, appliedQuery, refreshVersion]);

  function queryString() {
    const query = new URLSearchParams({ order });
    if (courseId) query.set('courseId', courseId);
    if (studentId) query.set('studentId', studentId);
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    return query.toString();
  }
  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const query = queryString();
    try { await load(query); setAppliedQuery(query); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load attendance.'); }
    finally { setBusy(false); }
  }
  async function download(format: 'xlsx' | 'pdf') {
    setBusy(true); setError('');
    try { await downloadAdminReport(user, format, appliedQuery); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not export attendance.'); }
    finally { setBusy(false); }
  }

  return (
    <section className="mt-6 rounded-3xl border border-[#e0ebe3] bg-white p-6 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">Master attendance</h2><p className="mt-1 text-sm text-[#7d9084]">Published present records across courses.</p></div><div className="flex gap-3"><button type="button" disabled={busy} onClick={() => void download('xlsx')} className="text-sm font-semibold text-[#39755f] hover:underline disabled:opacity-50">Export Excel</button><button type="button" disabled={busy} onClick={() => void download('pdf')} className="text-sm font-semibold text-[#39755f] hover:underline disabled:opacity-50">Export PDF</button></div></div>
      <form onSubmit={(event) => void apply(event)} className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className="text-xs font-semibold text-[#647971]">Course<select value={courseId} onChange={(event) => setCourseId(event.target.value)} className={`${field} mt-2`}><option value="">All courses</option>{courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-[#647971]">Student<select value={studentId} onChange={(event) => setStudentId(event.target.value)} className={`${field} mt-2`}><option value="">All students</option>{students.map((student) => <option key={student.id} value={student.id}>{student.name} · {student.email}</option>)}</select></label>
        <label className="text-xs font-semibold text-[#647971]">From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={`${field} mt-2`} /></label>
        <label className="text-xs font-semibold text-[#647971]">To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} className={`${field} mt-2`} /></label>
        <label className="text-xs font-semibold text-[#647971]">Sort<select value={order} onChange={(event) => setOrder(event.target.value as 'asc' | 'desc')} className={`${field} mt-2`}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></label>
        <button disabled={busy} className="self-end rounded-xl bg-[#184d3d] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#25694f] disabled:opacity-50">Apply filters</button>
      </form>
      {error && <p role="alert" className="mt-5 text-sm text-[#9b4939]">{error}</p>}
      <div className="mt-6 overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead className="border-b border-[#e8f0ea] text-xs uppercase tracking-wide text-[#8a9c90]"><tr><th className="pb-3 pr-4">Date</th><th className="pb-3 pr-4">Course</th><th className="pb-3 pr-4">Student</th><th className="pb-3">Status</th></tr></thead><tbody className="divide-y divide-[#edf2ee]">{rows.map((row) => <tr key={`${row.sessionId}:${row.email}`}><td className="py-3 pr-4 text-[#667d70]">{row.date}</td><td className="py-3 pr-4">{row.course}</td><td className="py-3 pr-4"><span className="font-semibold">{row.student}</span><br /><span className="text-xs text-[#84988b]">{row.email}</span></td><td className="py-3 text-[#39755f]">Present</td></tr>)}</tbody></table></div>
      {!rows.length && !error && <p className="py-5 text-sm text-[#83948a]">No published attendance matches these filters.</p>}
    </section>
  );
}

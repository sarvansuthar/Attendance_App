'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { adminApi } from '../lib/admin-client';

type Student = { id: string; name: string; email: string; whatsappNumber: string };

export function StudentDirectory({ user, refreshVersion }: { user: User; refreshVersion: number }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void adminApi<{ students: Student[] }>(user, `/students?search=${encodeURIComponent(appliedQuery)}`)
      .then((result) => { if (active) setStudents(result.students); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load students.'); });
    return () => { active = false; };
  }, [user, appliedQuery, refreshVersion]);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await adminApi<{ students: Student[] }>(user, `/students?search=${encodeURIComponent(query.trim())}`);
      setStudents(result.students);
      setAppliedQuery(query.trim());
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not search students.'); }
    finally { setBusy(false); }
  }

  return (
    <section className="mt-6 rounded-3xl border border-[#e0ebe3] bg-white p-6 sm:p-7">
      <h2 className="text-lg font-semibold">Students</h2><p className="mt-1 text-sm text-[#7d9084]">Find registered students by name or email.</p>
      <form onSubmit={(event) => void search(event)} className="mt-5 flex max-w-lg gap-2"><label htmlFor="student-search" className="sr-only">Search students</label><input id="student-search" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or institute email" className="w-full rounded-xl border border-[#d8e5dc] px-4 py-3 text-sm outline-none focus:border-[#4a9474]" /><button disabled={busy} className="rounded-xl bg-[#184d3d] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">Search</button></form>
      {error && <p role="alert" className="mt-4 text-sm text-[#9b4939]">{error}</p>}
      <ul className="mt-5 max-h-80 divide-y divide-[#edf2ee] overflow-y-auto">{students.map((student) => <li key={student.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><div><p className="font-semibold">{student.name}</p><p className="mt-1 text-xs text-[#84988b]">{student.email}</p></div><span className="text-xs text-[#647971]">{student.whatsappNumber}</span></li>)}</ul>
      {!students.length && !error && <p className="py-4 text-sm text-[#83948a]">No students found.</p>}
    </section>
  );
}

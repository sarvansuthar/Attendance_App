'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { adminApi } from '../lib/admin-client';

type ReviewSession = {
  course: { name: string };
  attendanceDate: string;
  status: 'CREATED' | 'ACTIVE' | 'STOPPED' | 'PUBLISHED' | 'DELETED';
  attendance: Array<{ markedAt: string; student: { id: string; name: string; email: string } }>;
};

export function ReviewPanel({ user, sessionId, refreshVersion, onClose, onChanged }: { user: User; sessionId: string; refreshVersion: number; onClose: () => void; onChanged: () => void }) {
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void adminApi<{ session: ReviewSession }>(user, `/sessions/${sessionId}`)
      .then((result) => { if (active) setSession(result.session); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load attendance.'); });
    return () => { active = false; };
  }, [user, sessionId, refreshVersion]);

  async function remove(studentId: string, name: string) {
    if (!window.confirm(`Remove ${name} from this session's pending attendance?`)) return;
    setBusy(true); setError('');
    try {
      await adminApi(user, `/sessions/${sessionId}/attendance/${studentId}`, { method: 'DELETE' });
      setSession((current) => current ? { ...current, attendance: current.attendance.filter((entry) => entry.student.id !== studentId) } : current);
      onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update attendance.'); }
    finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-10 grid place-items-center bg-[#10261eb3] p-5" role="dialog" aria-modal="true" aria-labelledby="review-title">
      <section className="w-full max-w-xl rounded-3xl bg-white p-7 shadow-2xl">
        <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-[#6f9b87]">Session attendance</p><h2 id="review-title" className="mt-1 text-xl font-semibold">{session?.course.name ?? 'Review attendance'}</h2>{session && <p className="mt-1 text-sm text-[#758a7d]">{session.attendanceDate.slice(0, 10)} · {session.attendance.length} present</p>}</div><button type="button" onClick={onClose} className="rounded-full px-3 py-2 text-sm font-semibold text-[#426656] hover:bg-[#eef5f0]">Close</button></div>
        {error && <p role="alert" className="mt-6 text-sm text-[#9b4939]">{error}</p>}
        {!session && !error && <p className="mt-6 text-sm text-[#758a7d]">Loading attendance…</p>}
        {session && <ul className="mt-6 max-h-80 divide-y divide-[#edf2ee] overflow-y-auto">{session.attendance.map(({ student }) => <li key={student.id} className="flex items-center justify-between gap-4 py-3"><div><p className="text-sm font-semibold">{student.name}</p><p className="mt-1 text-xs text-[#7c8f83]">{student.email}</p></div>{session.status !== 'PUBLISHED' && <button type="button" disabled={busy} onClick={() => void remove(student.id, student.name)} className="text-xs font-semibold text-[#ad6555] hover:underline disabled:opacity-50">Remove</button>}</li>)}</ul>}
        {session && !session.attendance.length && <p className="mt-6 text-sm text-[#758a7d]">No students have marked attendance.</p>}
      </section>
    </div>
  );
}

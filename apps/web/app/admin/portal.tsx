'use client';

import Link from 'next/link';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { io } from 'socket.io-client';
import { adminApi, getAdminAuth } from '../lib/admin-client';
import { getApiBaseUrl } from '../lib/api-base';
import { QrPanel } from './qr-panel';
import { ReviewPanel } from './review-panel';
import { AttendanceReport } from './attendance-report';
import { StudentDirectory } from './student-directory';
import { DeviceEvents } from './device-events';
import { createRefreshScheduler } from './refresh-scheduler';

type Course = { id: string; name: string; active: boolean };
type Session = {
  id: string;
  attendanceDate: string;
  startedAt: string | null;
  endedAt: string | null;
  status: 'CREATED' | 'ACTIVE' | 'STOPPED' | 'PUBLISHED' | 'DELETED';
  course: { id: string; name: string };
  _count: { attendance: number };
};
type Phase = 'checking' | 'unavailable' | 'login' | 'loading' | 'ready' | 'error';

const inputClass = 'w-full rounded-xl border border-[#d8e5dc] bg-white px-4 py-3 text-sm outline-none focus:border-[#4a9474] focus:ring-2 focus:ring-[#d9eee2]';
const buttonClass = 'rounded-xl bg-[#184d3d] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#25694f] disabled:cursor-not-allowed disabled:opacity-50';

export function AdminPortal() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [courses, setCourses] = useState<Course[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [courseName, setCourseName] = useState('');
  const [selectedCourse, setSelectedCourse] = useState('');
  const [date, setDate] = useState('');
  const [qrSession, setQrSession] = useState<string | null>(null);
  const [reviewSession, setReviewSession] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);

  const refresh = useCallback(async (currentUser: User) => {
    const [courseData, sessionData] = await Promise.all([
      adminApi<{ courses: Course[] }>(currentUser, '/courses'),
      adminApi<{ sessions: Session[] }>(currentUser, '/sessions'),
    ]);
    setCourses(courseData.courses);
    setSessions(sessionData.sessions);
    setRefreshVersion((version) => version + 1);
    setPhase('ready');
  }, []);

  useEffect(() => {
    const auth = getAdminAuth();
    if (!auth) { setPhase('unavailable'); return; }
    let mounted = true;
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!mounted) return;
      setUser(currentUser);
      setMessage('');
      if (!currentUser) { setPhase('login'); return; }
      setPhase('loading');
      void refresh(currentUser).catch((error: unknown) => {
        if (mounted) { setMessage(error instanceof Error ? error.message : 'Could not load the portal.'); setPhase('error'); }
      });
    });
    return () => { mounted = false; unsubscribe(); };
  }, [refresh]);

  useEffect(() => {
    if (!user || phase !== 'ready') return;
    const base = getApiBaseUrl();
    if (!base) return;
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduler = createRefreshScheduler(
      () => refresh(user),
      () => setMessage('Could not refresh attendance. Please try again.'),
    );
    const socket = process.env.NEXT_PUBLIC_DISABLE_REALTIME === 'true' ? null : io(base, {
      autoConnect: false,
      auth: (callback) => { void user.getIdToken().then((token) => callback({ token })).catch(() => callback({ token: '' })); },
    });
    socket?.on('data:changed', scheduler.schedule);
    socket?.on('disconnect', (reason) => {
      if (active && reason === 'io server disconnect') reconnectTimer = setTimeout(() => socket?.connect(), 1_000);
    });
    socket?.connect();
    const interval = setInterval(scheduler.schedule, 10_000);
    return () => { active = false; clearInterval(interval); scheduler.stop(); if (reconnectTimer) clearTimeout(reconnectTimer); socket?.disconnect(); };
  }, [user, phase, refresh]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const auth = getAdminAuth();
    if (!auth) return;
    setBusy(true); setMessage('');
    try { await signInWithEmailAndPassword(auth, email.trim(), password); setPassword(''); }
    catch { setMessage('Could not sign in. Check your email and password.'); }
    finally { setBusy(false); }
  }

  async function runAction(action: () => Promise<unknown>, success?: string) {
    if (!user) return;
    setBusy(true); setMessage('');
    try { await action(); await refresh(user); if (success) setMessage(success); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The request could not be completed.'); }
    finally { setBusy(false); }
  }

  async function logout() {
    const auth = getAdminAuth();
    if (auth) await signOut(auth);
    setQrSession(null);
  }

  if (phase !== 'ready') {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f7f6] px-6 py-16 text-[#162b2a]">
        <section className="w-full max-w-md rounded-3xl border border-[#dae8e0] bg-white p-8 shadow-[0_12px_45px_rgba(24,77,61,0.06)] sm:p-10">
          <Link href="/" className="text-sm font-semibold text-[#39755f] hover:underline">← All portals</Link>
          <p className="mt-12 text-xs font-bold uppercase tracking-[0.18em] text-[#79a390]">Attendance</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">Admin portal</h1>
          <p className="mt-3 text-sm leading-6 text-[#647971]">Sign in to manage courses and attendance.</p>
          {phase === 'login' && <form onSubmit={login} className="mt-8 space-y-4">
            <label className="block text-sm font-semibold">Email<input className={`${inputClass} mt-2`} type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label className="block text-sm font-semibold">Password<input className={`${inputClass} mt-2`} type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            <button className={`${buttonClass} w-full`} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>}
          {(phase === 'checking' || phase === 'loading') && <p className="mt-8 text-sm text-[#647971]">Loading portal…</p>}
          {phase === 'unavailable' && <p role="status" className="mt-8 rounded-2xl bg-[#f0f7f2] p-4 text-sm text-[#416e59]">Sign-in is not available yet. This portal is being set up.</p>}
          {message && <p role="alert" className="mt-5 rounded-xl bg-[#fff1ed] p-4 text-sm text-[#9b4939]">{message}</p>}
          {phase === 'error' && user && <button type="button" onClick={() => void logout()} className="mt-5 text-sm font-semibold text-[#27664f] hover:underline">Sign out</button>}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f4f7f6] px-5 py-7 text-[#162b2a] sm:px-9 lg:px-14">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dae6df] pb-6">
          <div><Link href="/" className="text-xs font-bold uppercase tracking-[0.18em] text-[#39755f]">Attendance</Link><h1 className="mt-2 text-2xl font-semibold tracking-tight">Admin portal</h1></div>
          <div className="flex items-center gap-4"><span className="hidden text-sm text-[#6b7e73] sm:block">{user?.email}</span><button type="button" onClick={() => void logout()} className="rounded-xl border border-[#d4e3d8] bg-white px-4 py-2 text-sm font-semibold text-[#37644e] hover:bg-[#f1f7f2]">Sign out</button></div>
        </header>
        <section className="mt-9 grid gap-4 sm:grid-cols-3" aria-label="Attendance overview">
          {[['Courses', courses.length], ['Active sessions', sessions.filter((session) => session.status === 'ACTIVE').length], ['Published sessions', sessions.filter((session) => session.status === 'PUBLISHED').length]].map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-[#e0ebe3] bg-white p-5"><p className="text-sm text-[#70867a]">{label}</p><p className="mt-3 text-3xl font-semibold">{value}</p></div>
          ))}
        </section>
        {message && <p role="status" className="mt-6 rounded-xl bg-[#edf6ef] px-4 py-3 text-sm text-[#39634d]">{message}</p>}
        <div className="mt-7 grid items-start gap-6 lg:grid-cols-[0.85fr_1.5fr]">
          <div className="space-y-6">
            <section className="rounded-3xl border border-[#e0ebe3] bg-white p-6">
              <h2 className="text-lg font-semibold">Courses</h2>
              <form className="mt-5 flex gap-2" onSubmit={(event) => { event.preventDefault(); void runAction(async () => { await adminApi(user!, '/courses', { method: 'POST', body: JSON.stringify({ name: courseName }) }); setCourseName(''); }, 'Course created.'); }}>
                <label className="sr-only" htmlFor="course-name">Course name</label><input id="course-name" className={inputClass} value={courseName} onChange={(event) => setCourseName(event.target.value)} maxLength={200} required placeholder="Course name" />
                <button className={buttonClass} disabled={busy}>Add</button>
              </form>
              <ul className="mt-5 divide-y divide-[#edf2ee]">{courses.map((course) => <li key={course.id} className="flex items-center justify-between gap-3 py-3 text-sm"><span>{course.name}</span><span className="flex gap-3"><button type="button" disabled={busy} onClick={() => { const name = window.prompt('Course name', course.name)?.trim(); if (name && name !== course.name) void runAction(() => adminApi(user!, `/courses/${course.id}`, { method: 'PATCH', body: JSON.stringify({ name }) }), 'Course updated.'); }} className="text-xs font-semibold text-[#39755f] hover:underline disabled:opacity-50">Edit</button><button type="button" disabled={busy} onClick={() => void runAction(() => adminApi(user!, `/courses/${course.id}`, { method: 'PATCH', body: JSON.stringify({ active: !course.active }) }))} className="text-xs font-semibold text-[#39755f] hover:underline disabled:opacity-50">{course.active ? 'Deactivate' : 'Activate'}</button></span></li>)}</ul>
              {!courses.length && <p className="mt-4 text-sm text-[#83948a]">No courses yet.</p>}
            </section>
            <section className="rounded-3xl border border-[#e0ebe3] bg-white p-6">
              <h2 className="text-lg font-semibold">New session</h2>
              <form className="mt-5 space-y-4" onSubmit={(event) => { event.preventDefault(); void runAction(async () => { await adminApi(user!, '/sessions', { method: 'POST', body: JSON.stringify({ courseId: selectedCourse, date }) }); setDate(''); }, 'Session created.'); }}>
                <label className="block text-sm font-semibold">Course<select className={`${inputClass} mt-2`} value={selectedCourse} onChange={(event) => setSelectedCourse(event.target.value)} required><option value="">Choose a course</option>{courses.filter((course) => course.active).map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}</select></label>
                <label className="block text-sm font-semibold">Attendance date<input className={`${inputClass} mt-2`} type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
                <button className={`${buttonClass} w-full`} disabled={busy || !courses.some((course) => course.active)}>Create session</button>
              </form>
            </section>
          </div>
          <section className="rounded-3xl border border-[#e0ebe3] bg-white p-6 sm:p-7">
            <div className="flex items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">Attendance sessions</h2><p className="mt-1 text-sm text-[#7d9084]">Manage sessions and display an active QR code.</p></div><button type="button" disabled={busy} onClick={() => void runAction(() => Promise.resolve())} className="text-sm font-semibold text-[#39755f] hover:underline">Refresh</button></div>
            <div className="mt-5 divide-y divide-[#edf2ee]">{sessions.map((session) => <article key={session.id} className="py-5 first:pt-1">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{session.course.name}</h3><p className="mt-1 text-sm text-[#7d9084]">{session.attendanceDate.slice(0, 10)} · {session._count.attendance} present</p><p className="mt-1 text-xs text-[#84988b]">Session ID: {session.id}</p><p className="mt-1 text-xs text-[#84988b]">Started: {session.startedAt ? new Date(session.startedAt).toLocaleString() : '—'} · Ended: {session.endedAt ? new Date(session.endedAt).toLocaleString() : '—'}</p></div><span className="rounded-full bg-[#edf6ef] px-3 py-1 text-xs font-semibold capitalize text-[#39755f]">{session.status.toLowerCase()}</span></div>
              <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold text-[#39755f]">
                <button disabled={busy} onClick={() => setReviewSession(session.id)} className="hover:underline disabled:opacity-50">Review</button>
                {session.status === 'CREATED' && <button disabled={busy} onClick={() => void runAction(() => adminApi(user!, `/sessions/${session.id}/start`, { method: 'POST' }), 'Session started.')} className="hover:underline disabled:opacity-50">Start</button>}
                {session.status === 'ACTIVE' && <><button disabled={busy} onClick={() => setQrSession(session.id)} className="hover:underline disabled:opacity-50">Show QR</button><button disabled={busy} onClick={() => void runAction(() => adminApi(user!, `/sessions/${session.id}/stop`, { method: 'POST' }), 'Session stopped.')} className="hover:underline disabled:opacity-50">Stop</button></>}
                {session.status === 'STOPPED' && <button disabled={busy} onClick={() => { if (window.confirm('Publish this attendance? Published records cannot be changed.')) void runAction(() => adminApi(user!, `/sessions/${session.id}/publish`, { method: 'POST' }), 'Attendance published.'); }} className="hover:underline disabled:opacity-50">Publish</button>}
                {session.status !== 'PUBLISHED' && <button disabled={busy} onClick={() => { if (window.confirm('Delete this unpublished session?')) void runAction(() => adminApi(user!, `/sessions/${session.id}/delete`, { method: 'POST' }), 'Session deleted.'); }} className="text-[#ad6555] hover:underline disabled:opacity-50">Delete</button>}
              </div>
            </article>)}</div>
            {!sessions.length && <p className="py-8 text-sm text-[#83948a]">No attendance sessions yet.</p>}
          </section>
        </div>
        {user && <AttendanceReport user={user} courses={courses} refreshVersion={refreshVersion} />}
        {user && <StudentDirectory user={user} refreshVersion={refreshVersion} />}
        {user && <DeviceEvents user={user} refreshVersion={refreshVersion} />}
      </div>
      {qrSession && user && <QrPanel user={user} sessionId={qrSession} onClose={() => setQrSession(null)} />}
      {reviewSession && user && <ReviewPanel user={user} sessionId={reviewSession} refreshVersion={refreshVersion} onClose={() => setReviewSession(null)} onChanged={() => { void refresh(user).catch(() => setMessage('Could not refresh attendance.')); }} />}
    </main>
  );
}

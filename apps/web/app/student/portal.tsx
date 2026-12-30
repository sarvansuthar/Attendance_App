'use client';

import Link from 'next/link';
import { createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { browserDeviceId, getStudentAuth, studentApi, StudentApiError } from '../lib/student-client';
import { Scanner } from './scanner';

type Profile = { id: string; name: string; email: string; whatsappNumber: string; logoutBlockedUntil: string | null };
type History = { id: string; markedAt: string; session: { id: string; attendanceDate: string; course: { id: string; name: string } } };
type Phase = 'checking' | 'unavailable' | 'login' | 'signup' | 'verify' | 'ready' | 'error';
const inputClass = 'w-full rounded-xl border border-[#d8e5dc] bg-white px-4 py-3 text-sm outline-none focus:border-[#4a9474] focus:ring-2 focus:ring-[#d9eee2]';
const buttonClass = 'rounded-xl bg-[#184d3d] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#25694f] disabled:cursor-not-allowed disabled:opacity-50';

export function StudentPortal() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [verified, setVerified] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [profile, setProfile] = useState<Profile | null>(null);
  const [history, setHistory] = useState<History[]>([]);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async (currentUser: User) => {
    let result: { student: Profile };
    try {
      result = await studentApi(currentUser, '/student/me');
    } catch (error) {
      if (!(error instanceof StudentApiError) || error.status !== 401) throw error;
      try {
        const opened = await studentApi<{ newDevice: boolean }>(currentUser, '/student/device-sessions', { method: 'POST', body: JSON.stringify({ deviceId: browserDeviceId(), client: 'web' }) });
        if (opened.newDevice) setMessage('A sign-in from a new device was detected for your account.');
      } catch (openError) {
        if (openError instanceof StudentApiError && openError.status === 404) { setPhase('verify'); return; }
        throw openError;
      }
      result = await studentApi(currentUser, '/student/me');
    }
    const records = await studentApi<{ history: History[] }>(currentUser, '/student/history');
    setProfile(result.student);
    setHistory(records.history);
    setPhase('ready');
  }, []);

  useEffect(() => {
    const auth = getStudentAuth();
    if (!auth) { setPhase('unavailable'); return; }
    let mounted = true;
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!mounted) return;
      setUser(currentUser); setMessage('');
      if (!currentUser) { setProfile(null); setHistory([]); setPhase('login'); return; }
      setPhase('checking');
      void load(currentUser).catch((error: unknown) => {
        if (mounted) { setMessage(error instanceof Error ? error.message : 'Could not load the portal.'); setPhase('error'); }
      });
    });
    return () => { mounted = false; unsubscribe(); };
  }, [load]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const auth = getStudentAuth();
    if (!auth) return;
    if (phase === 'signup' && !/^[^@\s]+@iitrpr\.ac\.in$/i.test(email.trim())) {
      setMessage('Please use your @iitrpr.ac.in institute email.');
      return;
    }
    setBusy(true); setMessage('');
    try {
      if (phase === 'signup') await createUserWithEmailAndPassword(auth, email.trim(), password);
      else await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword('');
    } catch { setMessage(phase === 'signup' ? 'Could not create the account. Check the email and password or try signing in.' : 'Could not sign in. Check your email and password.'); }
    finally { setBusy(false); }
  }

  async function sendCode() {
    if (!user) return;
    setBusy(true); setMessage('');
    try {
      const result = await studentApi<{ challengeId: string }>(user, '/registration/otp', { method: 'POST' });
      setChallengeId(result.challengeId); setCode(''); setVerified(false); setResendAt(Date.now() + 60_000);
      setMessage('A verification code was sent to your institute email.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not send a verification code.'); }
    finally { setBusy(false); }
  }

  async function completeRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setBusy(true); setMessage('');
    try {
      if (!verified) {
        await studentApi(user, '/registration/verify', { method: 'POST', body: JSON.stringify({ challengeId, code }) });
        setVerified(true);
      }
      await studentApi(user, '/registration/complete', { method: 'POST', body: JSON.stringify({ name, whatsappNumber }) });
      await load(user);
      setMessage('Your student account is ready.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not complete registration.'); }
    finally { setBusy(false); }
  }

  const scanned = useCallback((token: string) => {
    setScanning(false);
    if (!user) return;
    setBusy(true); setMessage('');
    void studentApi<{ attendance: { logoutBlockedUntil: string } }>(user, '/student/attendance', { method: 'POST', body: JSON.stringify({ token }) })
      .then((result) => {
        setProfile((current) => current ? { ...current, logoutBlockedUntil: result.attendance.logoutBlockedUntil } : current);
        setMessage('Attendance marked successfully.');
      })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not mark attendance.'))
      .finally(() => setBusy(false));
  }, [user]);

  async function logout() {
    if (!user) return;
    setBusy(true); setMessage('');
    try {
      await studentApi(user, '/student/logout', { method: 'POST' });
      const auth = getStudentAuth();
      if (auth) await signOut(auth);
    } catch (error) {
      if (error instanceof StudentApiError && error.until) setProfile((current) => current ? { ...current, logoutBlockedUntil: error.until! } : current);
      setMessage(error instanceof Error ? error.message : 'Could not log out.');
    } finally { setBusy(false); }
  }

  const remaining = Math.max(0, Math.ceil(((profile?.logoutBlockedUntil ? new Date(profile.logoutBlockedUntil).getTime() : 0) - now) / 1_000));
  const resendSeconds = Math.max(0, Math.ceil((resendAt - now) / 1_000));
  const courseCounts = new Map<string, { name: string; count: number }>();
  for (const entry of history) {
    const course = entry.session.course;
    const existing = courseCounts.get(course.id);
    courseCounts.set(course.id, { name: course.name, count: (existing?.count ?? 0) + 1 });
  }

  if (phase !== 'ready' || !profile || !user) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f7f6] px-6 py-16 text-[#162b2a]">
        <section className="w-full max-w-md rounded-3xl border border-[#dae8e0] bg-white p-8 shadow-[0_12px_45px_rgba(24,77,61,0.06)] sm:p-10">
          <Link href="/" className="text-sm font-semibold text-[#39755f] hover:underline">← All portals</Link>
          <p className="mt-10 text-xs font-bold uppercase tracking-[0.18em] text-[#79a390]">Attendance</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">Student portal</h1>
          {(phase === 'login' || phase === 'signup') && <>
            <p className="mt-3 text-sm leading-6 text-[#647971]">{phase === 'signup' ? 'Create your student account with your institute email.' : 'Sign in to view and mark your attendance.'}</p>
            <form onSubmit={(event) => void authenticate(event)} className="mt-7 space-y-4">
              {phase === 'signup' && <><label className="block text-sm font-semibold">Full name<input className={`${inputClass} mt-2`} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required /></label><label className="block text-sm font-semibold">WhatsApp mobile number<input className={`${inputClass} mt-2`} type="tel" autoComplete="tel" value={whatsappNumber} onChange={(event) => setWhatsappNumber(event.target.value)} maxLength={32} required /></label></>}
              <label className="block text-sm font-semibold">Institute email<input className={`${inputClass} mt-2`} type="email" autoComplete="username" placeholder="you@iitrpr.ac.in" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <label className="block text-sm font-semibold">Password<input className={`${inputClass} mt-2`} type="password" autoComplete={phase === 'signup' ? 'new-password' : 'current-password'} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              <button className={`${buttonClass} w-full`} disabled={busy}>{busy ? 'Please wait…' : phase === 'signup' ? 'Create account' : 'Sign in'}</button>
            </form>
            <button type="button" onClick={() => { setPhase(phase === 'login' ? 'signup' : 'login'); setMessage(''); }} className="mt-5 text-sm font-semibold text-[#39755f] hover:underline">{phase === 'login' ? 'New student? Create an account' : 'Already registered? Sign in'}</button>
          </>}
          {phase === 'verify' && user && <>
            <p className="mt-3 text-sm leading-6 text-[#647971]">Verify {user.email} to complete your student profile.</p>
            <button type="button" onClick={() => void sendCode()} disabled={busy || resendSeconds > 0} className="mt-6 text-sm font-semibold text-[#39755f] hover:underline disabled:opacity-50">{challengeId ? resendSeconds ? `Resend code in ${resendSeconds}s` : 'Resend verification code' : 'Send verification code'}</button>
            <form onSubmit={(event) => void completeRegistration(event)} className="mt-5 space-y-4">
              <label className="block text-sm font-semibold">Full name<input className={`${inputClass} mt-2`} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required /></label>
              <label className="block text-sm font-semibold">WhatsApp mobile number<input className={`${inputClass} mt-2`} type="tel" value={whatsappNumber} onChange={(event) => setWhatsappNumber(event.target.value)} maxLength={32} required /></label>
              {!verified && <label className="block text-sm font-semibold">Six-digit code<input className={`${inputClass} mt-2`} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" value={code} onChange={(event) => setCode(event.target.value)} maxLength={6} required /></label>}
              <button className={`${buttonClass} w-full`} disabled={busy || (!challengeId && !verified)}>{busy ? 'Please wait…' : verified ? 'Complete registration' : 'Verify and continue'}</button>
            </form>
            <button type="button" onClick={() => { const auth = getStudentAuth(); if (auth) void signOut(auth); }} className="mt-5 text-sm font-semibold text-[#39755f] hover:underline">Use another account</button>
          </>}
          {phase === 'checking' && <p className="mt-7 text-sm text-[#647971]">Loading portal…</p>}
          {phase === 'unavailable' && <p role="status" className="mt-7 rounded-2xl bg-[#f0f7f2] p-4 text-sm text-[#416e59]">Sign-in is not available yet. This portal is being set up.</p>}
          {phase === 'error' && user && <button type="button" onClick={() => { setPhase('checking'); void load(user).catch((error: unknown) => { setMessage(error instanceof Error ? error.message : 'Could not load the portal.'); setPhase('error'); }); }} className="mt-6 text-sm font-semibold text-[#39755f] hover:underline">Try again</button>}
          {message && <p role="status" className="mt-5 rounded-xl bg-[#f0f7f2] p-4 text-sm text-[#416e59]">{message}</p>}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f4f7f6] px-5 py-7 text-[#162b2a] sm:px-9 lg:px-14">
      <div className="mx-auto max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dae6df] pb-6"><div><Link href="/" className="text-xs font-bold uppercase tracking-[0.18em] text-[#39755f]">Attendance</Link><h1 className="mt-2 text-2xl font-semibold tracking-tight">Student portal</h1></div><button type="button" disabled={busy || remaining > 0} onClick={() => void logout()} className="rounded-xl border border-[#d4e3d8] bg-white px-4 py-2 text-sm font-semibold text-[#37644e] disabled:opacity-50">{remaining ? `Logout in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : 'Log out'}</button></header>
        <section className="mt-9 grid gap-6 md:grid-cols-[1.2fr_0.8fr]"><div className="rounded-3xl bg-[#184d3d] p-8 text-white"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#a7d9bd]">Welcome back</p><h2 className="mt-4 text-3xl font-semibold tracking-tight">{profile.name}</h2><p className="mt-2 text-sm text-[#b9d7c5]">{profile.email}</p><button type="button" onClick={() => setScanning(true)} disabled={busy} className="mt-8 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-[#184d3d] hover:bg-[#e5f3e8] disabled:opacity-50">Scan attendance QR</button></div><div className="rounded-3xl border border-[#e0ebe3] bg-white p-8"><p className="text-sm text-[#70867a]">Published sessions attended</p><p className="mt-4 text-4xl font-semibold">{history.length}</p><p className="mt-4 text-sm leading-6 text-[#83948a]">Attendance appears here after your instructor publishes a session.</p></div></section>
        {message && <p role="status" className="mt-6 rounded-xl bg-[#edf6ef] px-4 py-3 text-sm text-[#39634d]">{message}</p>}
        <section className="mt-6 rounded-3xl border border-[#e0ebe3] bg-white p-6 sm:p-7"><h2 className="text-lg font-semibold">Attendance by course</h2><p className="mt-1 text-sm text-[#7d9084]">Published sessions you attended.</p><ul className="mt-4 divide-y divide-[#edf2ee]">{Array.from(courseCounts, ([id, course]) => <li key={id} className="flex justify-between gap-4 py-3 text-sm"><span>{course.name}</span><span className="font-semibold text-[#39755f]">{course.count} present</span></li>)}</ul>{courseCounts.size === 0 && <p className="py-4 text-sm text-[#83948a]">No published attendance yet.</p>}</section>
        <section className="mt-6 rounded-3xl border border-[#e0ebe3] bg-white p-6 sm:p-7"><div className="flex items-center justify-between gap-4"><div><h2 className="text-lg font-semibold">Attendance history</h2><p className="mt-1 text-sm text-[#7d9084]">Published attendance across your courses.</p></div><button type="button" disabled={busy} onClick={() => { setBusy(true); void load(user).catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Could not refresh attendance.')).finally(() => setBusy(false)); }} className="text-sm font-semibold text-[#39755f] hover:underline disabled:opacity-50">Refresh</button></div><ul className="mt-5 divide-y divide-[#edf2ee]">{history.map((entry) => <li key={entry.id} className="flex items-center justify-between gap-4 py-4"><div><p className="text-sm font-semibold">{entry.session.course.name}</p><p className="mt-1 text-xs text-[#84988b]">{entry.session.attendanceDate.slice(0, 10)}</p></div><span className="rounded-full bg-[#edf6ef] px-3 py-1 text-xs font-semibold text-[#39755f]">Present</span></li>)}</ul>{!history.length && <p className="py-6 text-sm text-[#83948a]">No published attendance yet.</p>}</section>
      </div>
      {scanning && <Scanner onScan={scanned} onClose={() => setScanning(false)} />}
    </main>
  );
}

import { getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type User } from 'firebase/auth';
import { getApiBaseUrl } from './api-base';

export function getAdminAuth() {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!apiKey || !authDomain || !projectId || !getApiBaseUrl()) return null;
  // A named app keeps the administrator session separate from the student portal.
  const existing = getApps().find((candidate) => candidate.name === 'attendance-admin');
  const app = existing ?? initializeApp({ apiKey, authDomain, projectId }, 'attendance-admin');
  const auth = getAuth(app);
  const emulator = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL;
  if (!existing && emulator && process.env.NODE_ENV === 'development') connectAuthEmulator(auth, emulator, { disableWarnings: true });
  return auth;
}

export async function adminApi<T>(user: User, path: string, init: RequestInit = {}): Promise<T> {
  const base = getApiBaseUrl();
  if (!base) throw new Error('The portal is not configured yet.');
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${base.replace(/\/$/, '')}/v1/admin${path}`, { ...init, headers, cache: 'no-store' });
  if (!response.ok) {
    let message = 'The request could not be completed.';
    try {
      const payload = await response.json() as { error?: unknown };
      if (typeof payload.error === 'string') message = payload.error;
    } catch { /* Keep the generic error if the response is not JSON. */ }
    throw new Error(message);
  }
  return await response.json() as T;
}

export async function downloadAdminReport(user: User, format: 'xlsx' | 'pdf', query: string): Promise<void> {
  const base = getApiBaseUrl();
  if (!base) throw new Error('The portal is not configured yet.');
  const response = await fetch(`${base.replace(/\/$/, '')}/v1/admin/attendance/export.${format}?${query}`, {
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    let message = 'The report could not be exported.';
    try {
      const payload = await response.json() as { error?: unknown };
      if (typeof payload.error === 'string') message = payload.error;
    } catch { /* Keep the generic error if the response is not JSON. */ }
    throw new Error(message);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `attendance.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

import { getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type User } from 'firebase/auth';
import { getApiBaseUrl } from './api-base';

export function getStudentAuth() {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!apiKey || !authDomain || !projectId || !getApiBaseUrl()) return null;
  const existing = getApps().find((candidate) => candidate.name === 'attendance-student');
  const app = existing ?? initializeApp({ apiKey, authDomain, projectId }, 'attendance-student');
  const auth = getAuth(app);
  const emulator = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL;
  if (!existing && emulator && process.env.NODE_ENV === 'development') connectAuthEmulator(auth, emulator, { disableWarnings: true });
  return auth;
}

export class StudentApiError extends Error {
  readonly status: number;
  readonly until: string | undefined;
  constructor(status: number, message: string, until?: string) {
    super(message);
    this.status = status;
    this.until = until;
  }
}

export async function studentApi<T>(user: User, path: string, init: RequestInit = {}): Promise<T> {
  const base = getApiBaseUrl();
  if (!base) throw new Error('The portal is not configured yet.');
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${base.replace(/\/$/, '')}/v1${path}`, { ...init, headers, credentials: 'include', cache: 'no-store' });
  if (!response.ok) {
    let message = 'The request could not be completed.';
    let until: string | undefined;
    try {
      const payload = await response.json() as { error?: unknown; until?: unknown };
      if (typeof payload.error === 'string') message = payload.error;
      if (typeof payload.until === 'string') until = payload.until;
    } catch { /* Keep the generic message for a non-JSON response. */ }
    throw new StudentApiError(response.status, message, until);
  }
  return await response.json() as T;
}

/** This is a registration identifier, not a secret or a hardware fingerprint. */
export function browserDeviceId(): string {
  try {
    const stored = localStorage.getItem('attendance-device-id');
    if (stored && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stored)) return stored;
    const created = crypto.randomUUID();
    localStorage.setItem('attendance-device-id', created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

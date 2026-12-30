import { applicationDefault, cert, type Credential, type ServiceAccount } from 'firebase-admin/app';

/** Parse the server-only environment value without logging its private fields. */
export function parseServiceAccount(raw: string, expectedProjectId: string): ServiceAccount {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('Firebase service account configuration is invalid'); }
  if (!value || typeof value !== 'object') throw new Error('Firebase service account configuration is invalid');
  const record = value as Record<string, unknown>;
  const projectId = record.project_id ?? record.projectId;
  const clientEmail = record.client_email ?? record.clientEmail;
  const privateKey = record.private_key ?? record.privateKey;
  if (typeof projectId !== 'string' || projectId !== expectedProjectId ||
      typeof clientEmail !== 'string' || !clientEmail.trim() ||
      typeof privateKey !== 'string' || !privateKey.trim()) {
    throw new Error('Firebase service account configuration is invalid');
  }
  return { projectId, clientEmail, privateKey };
}

export function firebaseCredential(env: NodeJS.ProcessEnv, expectedProjectId: string): Credential {
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) return applicationDefault();
  const account = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON, expectedProjectId);
  try { return cert(account); } catch { throw new Error('Firebase service account configuration is invalid'); }
}

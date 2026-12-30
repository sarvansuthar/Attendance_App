import type { PrismaClient } from '@prisma/client';
import type { ApiDependencies } from '../http/app.js';
import { completeStudentRegistration, confirmRegistrationOtp, RegistrationError, requestRegistrationOtp, type EmailSender } from './registration.js';

interface FirebaseDirectory {
  getUser(uid: string): Promise<{ uid: string; email?: string | undefined; disabled: boolean }>;
}

export function createRegistrationApi(prisma: PrismaClient, directory: FirebaseDirectory, sender: EmailSender, secret: Buffer): NonNullable<ApiDependencies['registration']> {
  async function identity(uid: string) {
    const user = await directory.getUser(uid);
    if (user.disabled || !user.email || user.uid !== uid) throw new RegistrationError('invalid-email');
    return { uid, email: user.email };
  }
  return {
    async requestOtp(uid) { return requestRegistrationOtp(prisma, await identity(uid), sender, secret); },
    async confirmOtp(uid, challengeId, code) { await confirmRegistrationOtp(prisma, await identity(uid), challengeId, code, secret); },
    async complete(uid, name, whatsappNumber) { return completeStudentRegistration(prisma, await identity(uid), name, whatsappNumber); },
  };
}

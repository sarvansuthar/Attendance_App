import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { issueEmailOtp, verifyEmailOtp } from './email-otp.js';
import { hasAllowedStudentEmailDomain } from './student-email.js';

export const OTP_LIFETIME_MS = 10 * 60_000;
export const OTP_RESEND_MS = 60_000;
export const OTP_MAX_ATTEMPTS = 5;
const OTP_DIGITS = 6;

export class RegistrationError extends Error {
  readonly code: 'invalid-email' | 'already-registered' | 'cooldown' | 'invalid-code' | 'not-verified';
  constructor(code: RegistrationError['code']) {
    super({
      'invalid-email': 'An @iitrpr.ac.in email address is required',
      'already-registered': 'This student is already registered',
      cooldown: 'Wait before requesting another code',
      'invalid-code': 'The verification code is invalid or expired',
      'not-verified': 'Verify your email before completing registration',
    }[code]);
    this.code = code;
    this.name = 'RegistrationError';
  }
}

export interface RegistrationIdentity {
  uid: string;
  email: string;
}
export interface EmailSender {
  sendOtp(email: string, code: string): Promise<void>;
}

function normalizedEmail(identity: RegistrationIdentity): string {
  const email = identity.email.trim().toLowerCase();
  if (!identity.uid || !hasAllowedStudentEmailDomain(email)) throw new RegistrationError('invalid-email');
  return email;
}

/** The identity must come from verified Firebase credentials and an authoritative Firebase user lookup. */
export async function requestRegistrationOtp(
  prisma: PrismaClient, identity: RegistrationIdentity, sender: EmailSender, secret: Buffer, now = new Date(),
): Promise<{ challengeId: string; expiresAt: Date }> {
  const email = normalizedEmail(identity);
  const issued = issueEmailOtp(identity.uid, secret, OTP_DIGITS);
  const expiresAt = new Date(now.getTime() + OTP_LIFETIME_MS);
  await prisma.$transaction(async (tx) => {
    // Upsert takes the row lock even for simultaneous first-time requests.
    const challenge = await tx.registrationChallenge.upsert({
      where: { firebaseUid: identity.uid },
      update: { updatedAt: now },
      create: {
        id: randomUUID(), firebaseUid: identity.uid, email,
        digest: '0'.repeat(64), expiresAt: new Date(0), lastSentAt: new Date(0),
      },
    });
    if (await tx.student.findFirst({ where: { OR: [{ firebaseUid: identity.uid }, { email }] }, select: { id: true } })) {
      throw new RegistrationError('already-registered');
    }
    if (now.getTime() < challenge.lastSentAt.getTime() + OTP_RESEND_MS) throw new RegistrationError('cooldown');
    await tx.registrationChallenge.update({
      where: { firebaseUid: identity.uid },
      data: { id: issued.challengeId, email, digest: issued.digest, expiresAt, lastSentAt: now, failedAttempts: 0, verifiedAt: null, completedAt: null },
    });
  });
  // A delivery failure leaves a short cooldown; the code itself is never stored or logged.
  await sender.sendOtp(email, issued.code);
  return { challengeId: issued.challengeId, expiresAt };
}

export async function confirmRegistrationOtp(
  prisma: PrismaClient, identity: RegistrationIdentity, challengeId: string, code: string, secret: Buffer, now = new Date(),
): Promise<void> {
  const email = normalizedEmail(identity);
  const valid = await prisma.$transaction(async (tx) => {
    // Lock before checking/incrementing attempts so concurrent guesses cannot bypass the limit.
    const locked = await tx.registrationChallenge.updateMany({ where: { firebaseUid: identity.uid }, data: { updatedAt: now } });
    if (!locked.count) return false;
    const challenge = await tx.registrationChallenge.findUniqueOrThrow({ where: { firebaseUid: identity.uid } });
    if (challenge.id !== challengeId || challenge.email !== email || challenge.completedAt || challenge.verifiedAt || challenge.expiresAt <= now || challenge.failedAttempts >= OTP_MAX_ATTEMPTS) return false;
    if (!verifyEmailOtp(identity.uid, challenge.id, code, challenge.digest, secret, OTP_DIGITS)) {
      await tx.registrationChallenge.update({ where: { firebaseUid: identity.uid }, data: { failedAttempts: { increment: 1 } } });
      return false;
    }
    await tx.registrationChallenge.update({ where: { firebaseUid: identity.uid }, data: { verifiedAt: now } });
    return true;
  });
  if (!valid) throw new RegistrationError('invalid-code');
}

export async function completeStudentRegistration(
  prisma: PrismaClient, identity: RegistrationIdentity, name: string, whatsappNumber: string, now = new Date(),
) {
  const email = normalizedEmail(identity);
  return prisma.$transaction(async (tx) => {
    const locked = await tx.registrationChallenge.updateMany({ where: { firebaseUid: identity.uid }, data: { updatedAt: now } });
    if (!locked.count) throw new RegistrationError('not-verified');
    const challenge = await tx.registrationChallenge.findUniqueOrThrow({ where: { firebaseUid: identity.uid } });
    if (challenge.email !== email || !challenge.verifiedAt || challenge.completedAt || now.getTime() >= challenge.verifiedAt.getTime() + OTP_LIFETIME_MS) {
      throw new RegistrationError('not-verified');
    }
    if (await tx.student.findFirst({ where: { OR: [{ firebaseUid: identity.uid }, { email }] }, select: { id: true } })) {
      throw new RegistrationError('already-registered');
    }
    const student = await tx.student.create({ data: { firebaseUid: identity.uid, email, name, whatsappNumber } });
    await tx.registrationChallenge.update({ where: { firebaseUid: identity.uid }, data: { completedAt: now } });
    return { id: student.id, name: student.name, email: student.email };
  });
}

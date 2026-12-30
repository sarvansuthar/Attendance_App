import { PrismaClient } from '@prisma/client';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { readConfig } from './config.js';

const config = readConfig(process.env);
const uid = process.env.INITIAL_ADMIN_UID?.trim();
if (!uid) throw new Error('INITIAL_ADMIN_UID is required');
const firebase = initializeApp({ credential: applicationDefault(), projectId: config.FIREBASE_PROJECT_ID });
const identity = await getAuth(firebase).getUser(uid);
if (!identity.email || !identity.emailVerified || identity.disabled) {
  throw new Error('The administrator must have an enabled Firebase account with a verified email address');
}

const prisma = new PrismaClient();
try {
  const existing = await prisma.admin.findUnique({ where: { firebaseUid: uid } });
  if (existing) {
    if (existing.email !== identity.email) throw new Error('The existing administrator email does not match Firebase');
    console.log('Administrator is already provisioned.');
  } else {
    await prisma.admin.create({ data: { firebaseUid: uid, email: identity.email } });
    console.log('Administrator provisioned.');
  }
} finally {
  await prisma.$disconnect();
}

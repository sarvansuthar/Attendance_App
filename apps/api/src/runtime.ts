import { PrismaClient } from '@prisma/client';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { firebaseCredential } from './auth/credentials.js';
import { firebaseTokenVerifier } from './auth/firebase.js';
import { readConfig, readRegistrationConfig } from './config.js';
import { createApp } from './http/app.js';
import { PostgresRateLimitStore } from './http/postgres-rate-limit-store.js';
import { createPrismaDependencies } from './http/prisma-dependencies.js';
import { createRegistrationApi } from './registration/api.js';
import { smtpEmailSender } from './registration/smtp.js';
import { createStudentApi } from './student/api.js';

/** One runtime per process or serverless function instance. */
export function createApiRuntime(env: NodeJS.ProcessEnv) {
  const config = readConfig(env);
  if (env.FIREBASE_AUTH_EMULATOR_HOST && env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
    throw new Error('Firebase Auth emulator is permitted only in development or test mode');
  }
  const registrationConfig = readRegistrationConfig(env);
  const firebase = initializeApp({ credential: firebaseCredential(env, config.FIREBASE_PROJECT_ID), projectId: config.FIREBASE_PROJECT_ID });
  const prisma = new PrismaClient();
  const deps = createPrismaDependencies(prisma, firebaseTokenVerifier(getAuth(firebase)), config.ATTENDANCE_TIME_ZONE);
  deps.student = createStudentApi(prisma);
  if (registrationConfig) {
    deps.registration = createRegistrationApi(prisma, getAuth(firebase), smtpEmailSender(registrationConfig.smtp), registrationConfig.secret);
  }
  const serverless = env.VERCEL === '1';
  const rateLimitStores = serverless ? {
    network: new PostgresRateLimitStore(prisma, 'network'),
    failedAuth: new PostgresRateLimitStore(prisma, 'auth-failure'),
    authenticated: new PostgresRateLimitStore(prisma, 'identity'),
  } : undefined;
  let notify = () => {};
  const app = createApp(deps, {
    allowedOrigins: config.allowedOrigins,
    secureCookies: env.NODE_ENV === 'production',
    ...(serverless ? { trustProxy: true, rateLimitStores: rateLimitStores! } : {}),
    onAdminDataChanged: () => notify(),
  });
  return { app, deps, config, prisma, setNotifier(callback: () => void) { notify = callback; } };
}

import { z } from 'zod';

const environment = z.object({
  DATABASE_URL: z.string().min(1),
  FIREBASE_PROJECT_ID: z.string().min(1),
  ATTENDANCE_TIME_ZONE: z.string().min(1),
  CORS_ORIGINS: z.string().default(''),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
});

export function readConfig(env: NodeJS.ProcessEnv) {
  const result = environment.safeParse(env);
  if (!result.success) {
    throw new Error(`Missing or invalid configuration: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  }
  const config = result.data;
  // Reject wildcard or malformed origin entries rather than allowing all sites.
  const allowedOrigins = config.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
  for (const origin of allowedOrigins) {
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) throw new Error('Invalid origin');
    } catch {
      throw new Error('CORS_ORIGINS must be a comma-separated list of exact HTTP(S) origins');
    }
  }
  new Intl.DateTimeFormat('en-GB', { timeZone: config.ATTENDANCE_TIME_ZONE });
  return { ...config, allowedOrigins };
}

const registrationEnvironment = z.object({
  OTP_SECRET_HEX: z.string().regex(/^(?:[a-fA-F0-9]{2}){32,}$/),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535),
  SMTP_SECURE: z.enum(['true', 'false']),
  SMTP_USER: z.string().min(1),
  SMTP_PASSWORD: z.string().min(1),
  SMTP_FROM: z.string().min(1).refine((value) => !/[\r\n]/.test(value)),
});

export function readRegistrationConfig(env: NodeJS.ProcessEnv) {
  if (!env.REGISTRATION_ENABLED || env.REGISTRATION_ENABLED === 'false') return null;
  if (env.REGISTRATION_ENABLED !== 'true') throw new Error('REGISTRATION_ENABLED must be true or false');
  const result = registrationEnvironment.safeParse(env);
  if (!result.success) throw new Error(`Missing or invalid registration configuration: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  const config = result.data;
  return {
    secret: Buffer.from(config.OTP_SECRET_HEX, 'hex'),
    smtp: { host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE === 'true', user: config.SMTP_USER, password: config.SMTP_PASSWORD, from: config.SMTP_FROM },
  };
}

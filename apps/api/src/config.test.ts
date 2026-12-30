import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig, readRegistrationConfig } from './config.js';

const base = {
  DATABASE_URL: 'postgresql://localhost/test',
  FIREBASE_PROJECT_ID: 'project',
  ATTENDANCE_TIME_ZONE: 'Asia/Kolkata',
};

test('reads explicit allowed origins and validates required configuration', () => {
  const config = readConfig({ ...base, CORS_ORIGINS: 'https://student.example, https://admin.example' });
  assert.deepEqual(config.allowedOrigins, ['https://student.example', 'https://admin.example']);
  assert.throws(() => readConfig({ ...base, CORS_ORIGINS: '*' }), /CORS_ORIGINS/);
  assert.throws(() => readConfig({ ...base, ATTENDANCE_TIME_ZONE: 'Invalid/Zone' }), RangeError);
  assert.throws(() => readConfig({ ...base, FIREBASE_PROJECT_ID: '' }), /FIREBASE_PROJECT_ID/);
});

test('registration is disabled unless complete secure SMTP configuration is supplied', () => {
  assert.equal(readRegistrationConfig({}), null);
  assert.throws(() => readRegistrationConfig({ REGISTRATION_ENABLED: 'true' }), /OTP_SECRET_HEX/);
  const config = readRegistrationConfig({ REGISTRATION_ENABLED: 'true', OTP_SECRET_HEX: 'ab'.repeat(32), SMTP_HOST: 'smtp.example', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'user', SMTP_PASSWORD: 'secret', SMTP_FROM: 'attendance@example.test' });
  assert.equal(config?.secret.length, 32);
  assert.equal(config?.smtp.port, 587);
  assert.equal(config?.smtp.secure, false);
});

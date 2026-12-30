import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { AddressInfo } from 'node:net';
import type { Options as RateLimitOptions } from 'express-rate-limit';
import { changeSessionStatus } from '../attendance/change-session-status.js';
import { issueSessionQr } from '../attendance/issue-session-qr.js';
import { AttendanceAlreadyMarkedError, InvalidAttendanceQrError, markAttendance } from '../attendance/mark-attendance.js';
import { publishAttendance } from '../attendance/publish.js';
import { createApp } from '../http/app.js';
import { PostgresRateLimitStore } from '../http/postgres-rate-limit-store.js';
import { createPrismaDependencies } from '../http/prisma-dependencies.js';
import { completeStudentRegistration, confirmRegistrationOtp, OTP_RESEND_MS, RegistrationError, requestRegistrationOtp } from '../registration/registration.js';
import { createDeviceSession, findDeviceSession, logoutDevice, LogoutRestrictedError, StudentSessionError } from '../student/device-session.js';
import { createStudentApi } from '../student/api.js';
import { createRegistrationApi } from '../registration/api.js';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { firebaseTokenVerifier } from '../auth/firebase.js';

const db = new PrismaClient();
after(async () => db.$disconnect());

test('application tables deny Supabase public roles and enforce row security', async () => {
  const tables = await db.$queryRaw<Array<{ name: string; rls: boolean; public_grant: boolean; anon_grant: boolean; authenticated_grant: boolean }>>`
    SELECT c.relname AS name, c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) privilege WHERE privilege.grantee = 0) AS public_grant,
      has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS anon_grant,
      has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS authenticated_grant
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`;
  for (const name of ['Student', 'RegistrationChallenge', 'DeviceSession', 'Admin', 'AuditLog', 'Course',
    'AttendanceSession', 'SessionAttendance', 'MasterAttendance', 'QrToken', 'ApiRateLimit', '_prisma_migrations']) {
    assert.ok(tables.some((table) => table.name === name), `${name} must exist`);
  }
  for (const table of tables) {
    assert.equal(table.rls, true, `${table.name} must have row security`);
    assert.equal(table.public_grant, false, `${table.name} must not grant public access`);
    assert.equal(table.anon_grant, false, `${table.name} must not grant anon access`);
    assert.equal(table.authenticated_grant, false, `${table.name} must not grant authenticated access`);
  }
});

test('separate API instances share authenticated rate limits', async () => {
  const uid = 'shared-limiter-admin';
  await db.admin.create({ data: { firebaseUid: uid, email: 'shared-limiter-admin@example.test' } });
  const deps = createPrismaDependencies(db, async (token) => ({ uid: token }), 'Asia/Kolkata');
  const makeApp = () => createApp(deps, {
    requestsPerMinute: 20,
    authenticatedRequestsPerMinute: 2,
    rateLimitStores: {
      network: new PostgresRateLimitStore(db, 'network'),
      failedAuth: new PostgresRateLimitStore(db, 'auth-failure'),
      authenticated: new PostgresRateLimitStore(db, 'identity'),
    },
  });
  const servers = await Promise.all([makeApp(), makeApp()].map((app) => new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  })));
  const request = (index: number) => fetch(`http://127.0.0.1:${(servers[index]!.address() as AddressInfo).port}/v1/admin/courses`, {
    headers: { Authorization: `Bearer ${uid}` },
  });
  try {
    assert.equal((await request(0)).status, 200);
    assert.equal((await request(1)).status, 200);
    assert.equal((await request(0)).status, 429);
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
});

test('shared counters increment atomically and expire', async () => {
  const key = `atomic-${randomUUID()}`;
  const first = new PostgresRateLimitStore(db, 'identity');
  const second = new PostgresRateLimitStore(db, 'identity');
  const options = { windowMs: 1000 } as RateLimitOptions;
  first.init(options);
  second.init(options);
  const counts = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? first : second).increment(key)));
  assert.deepEqual(counts.map((entry) => entry.totalHits).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal((await first.increment(key)).totalHits, 1);
  await first.resetKey(key);
});

test('PostgreSQL enforces concurrent scan and publication invariants', async () => {
  const admin = await db.admin.create({ data: { firebaseUid: 'admin-test', email: 'admin@example.test' } });
  const student = await db.student.create({ data: { firebaseUid: 'student-test', email: 'student@iitrpr.ac.in', name: 'Student', whatsappNumber: '+911234567890' } });
  const deviceToken = await createDeviceSession(db, student.firebaseUid, randomUUID());
  const device = await findDeviceSession(db, student.firebaseUid, deviceToken.token);
  const course = await db.course.create({ data: { name: 'Test course' } });
  const session = await db.attendanceSession.create({ data: { courseId: course.id, attendanceDate: new Date('2026-01-01T00:00:00Z') } });
  await changeSessionStatus(db, session.id, admin.id, 'start');
  const qr = await issueSessionQr(db, session.id);

  const scans = await Promise.allSettled([
    markAttendance(db, student.id, device.id, qr.token),
    markAttendance(db, student.id, device.id, qr.token),
  ]);
  assert.equal(scans.filter((result) => result.status === 'fulfilled').length, 1);
  const failedScan = scans.find((result) => result.status === 'rejected');
  assert.ok(failedScan && failedScan.status === 'rejected' && failedScan.reason instanceof AttendanceAlreadyMarkedError);
  assert.equal(await db.sessionAttendance.count({ where: { sessionId: session.id, studentId: student.id } }), 1);
  assert.ok((await db.student.findUniqueOrThrow({ where: { id: student.id } })).logoutBlockedUntil);
  const otherToken = await createDeviceSession(db, student.firebaseUid, randomUUID());
  const otherDevice = await findDeviceSession(db, student.firebaseUid, otherToken.token);
  await assert.rejects(logoutDevice(db, student.id, otherDevice.id), LogoutRestrictedError);
  const blockedUntil = (await db.student.findUniqueOrThrow({ where: { id: student.id } })).logoutBlockedUntil!;
  await logoutDevice(db, student.id, otherDevice.id, new Date(blockedUntil.getTime() + 1));
  await assert.rejects(findDeviceSession(db, student.firebaseUid, otherToken.token), StudentSessionError);

  await changeSessionStatus(db, session.id, admin.id, 'stop');
  await assert.rejects(markAttendance(db, student.id, device.id, qr.token), InvalidAttendanceQrError);
  const results = await Promise.all([
    publishAttendance(db, session.id, admin.id),
    publishAttendance(db, session.id, admin.id),
  ]);
  assert.deepEqual(results.sort(), ['already-published', 'published']);
  assert.equal(await db.masterAttendance.count({ where: { sessionId: session.id } }), 1);
  assert.equal(await db.auditLog.count({ where: { targetId: session.id, action: 'SESSION_PUBLISHED' } }), 1);

  const rollbackSession = await db.attendanceSession.create({ data: { courseId: course.id, attendanceDate: new Date('2026-01-01T00:00:00Z'), status: 'STOPPED' } });
  await db.sessionAttendance.create({ data: { sessionId: rollbackSession.id, studentId: student.id } });
  await assert.rejects(publishAttendance(db, rollbackSession.id, randomUUID()));
  assert.equal((await db.attendanceSession.findUniqueOrThrow({ where: { id: rollbackSession.id } })).status, 'STOPPED');
  assert.equal(await db.masterAttendance.count({ where: { sessionId: rollbackSession.id } }), 0);
});

test('admin HTTP routes operate against PostgreSQL with an injected identity verifier', async () => {
  const adminUid = 'http-admin-test';
  await db.admin.create({ data: { firebaseUid: adminUid, email: 'http-admin@example.test' } });
  const student = await db.student.create({ data: { firebaseUid: 'http-student-test', email: 'http@iitrpr.ac.in', name: 'HTTP Student', whatsappNumber: '+911234567891' } });
  const secondStudent = await db.student.create({ data: { firebaseUid: 'http-student-two', email: 'http2@iitrpr.ac.in', name: 'Second Student', whatsappNumber: '+911234567892' } });
  const firstDevice = await findDeviceSession(db, student.firebaseUid, (await createDeviceSession(db, student.firebaseUid, randomUUID())).token);
  const secondDevice = await findDeviceSession(db, secondStudent.firebaseUid, (await createDeviceSession(db, secondStudent.firebaseUid, randomUUID())).token);
  const deps = createPrismaDependencies(db, async (token) => ({ uid: token }), 'Asia/Kolkata');
  const app = createApp(deps);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/admin`;
  const headers = { Authorization: `Bearer ${adminUid}`, 'Content-Type': 'application/json' };
  try {
    assert.equal((await fetch(`${base}/courses`)).status, 401);
    const courseResponse = await fetch(`${base}/courses`, { method: 'POST', headers, body: JSON.stringify({ name: 'API course' }) });
    assert.equal(courseResponse.status, 201);
    const course = (await courseResponse.json() as { course: { id: string } }).course;
    const sessionResponse = await fetch(`${base}/sessions`, { method: 'POST', headers, body: JSON.stringify({ courseId: course.id, date: '2026-01-01' }) });
    assert.equal(sessionResponse.status, 201);
    const session = (await sessionResponse.json() as { session: { id: string } }).session;
    assert.equal((await fetch(`${base}/sessions/${session.id}/start`, { method: 'POST', headers })).status, 200);
    const qrResponse = await fetch(`${base}/sessions/${session.id}/qr`, { method: 'POST', headers });
    assert.equal(qrResponse.status, 200);
    const qr = await qrResponse.json() as { token: string };
    await markAttendance(db, student.id, firstDevice.id, qr.token);
    await markAttendance(db, secondStudent.id, secondDevice.id, qr.token);
    assert.equal((await fetch(`${base}/sessions/${session.id}/stop`, { method: 'POST', headers })).status, 200);
    const removal = await fetch(`${base}/sessions/${session.id}/attendance/${secondStudent.id}`, { method: 'DELETE', headers });
    assert.equal(removal.status, 200);
    assert.deepEqual(await removal.json(), { removed: true });
    const review = await fetch(`${base}/sessions/${session.id}`, { headers });
    const reviewData = await review.json() as { session: { attendance: Array<{ student: { id: string } }> } };
    assert.equal(reviewData.session.attendance[0]?.student.id, student.id);
    assert.equal((await fetch(`${base}/sessions/${session.id}/publish`, { method: 'POST', headers })).status, 200);
    assert.equal((await fetch(`${base}/sessions/${session.id}/attendance/${student.id}`, { method: 'DELETE', headers })).status, 409);
    assert.equal(await db.masterAttendance.count({ where: { sessionId: session.id, studentId: student.id } }), 1);
    const filter = `courseId=${course.id}&studentId=${student.id}&from=2026-01-01&to=2026-01-01&status=PRESENT`;
    const report = await fetch(`${base}/attendance?${filter}`, { headers });
    assert.equal(report.status, 200);
    const reportData = await report.json() as { attendance: Array<{ sessionId: string; student: string }> };
    assert.deepEqual(reportData.attendance.map((row) => [row.sessionId, row.student]), [[session.id, 'HTTP Student']]);
    const xlsx = await fetch(`${base}/attendance/export.xlsx?${filter}`, { headers });
    assert.equal(xlsx.status, 200);
    assert.equal(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
    const pdf = await fetch(`${base}/attendance/export.pdf?${filter}`, { headers });
    assert.equal(pdf.status, 200);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    assert.equal(await db.auditLog.count({ where: { adminId: (await db.admin.findUniqueOrThrow({ where: { firebaseUid: adminUid } })).id, action: 'ATTENDANCE_EXPORTED' } }), 2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('registration enforces cooldown, attempts, OTP verification and uniqueness', async () => {
  const identity = { uid: 'registration-test', email: 'Registration@iitrpr.ac.in' };
  const secret = randomBytes(32);
  const delivered: string[] = [];
  const sender = { async sendOtp(_email: string, code: string) { delivered.push(code); } };
  const now = new Date('2026-01-01T10:00:00Z');
  const requests = await Promise.allSettled([
    requestRegistrationOtp(db, identity, sender, secret, now),
    requestRegistrationOtp(db, identity, sender, secret, now),
  ]);
  assert.equal(requests.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(delivered.length, 1);
  const first = requests.find((result) => result.status === 'fulfilled');
  assert.ok(first && first.status === 'fulfilled');
  await assert.rejects(completeStudentRegistration(db, identity, 'Student', '+911234567890', now), RegistrationError);
  const wrong = delivered[0] === '000000' ? '000001' : '000000';
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(confirmRegistrationOtp(db, identity, first.value.challengeId, wrong, secret, now), RegistrationError);
  }
  await assert.rejects(confirmRegistrationOtp(db, identity, first.value.challengeId, delivered[0]!, secret, now), RegistrationError);
  const later = new Date(now.getTime() + OTP_RESEND_MS);
  const second = await requestRegistrationOtp(db, identity, sender, secret, later);
  await assert.rejects(confirmRegistrationOtp(db, identity, first.value.challengeId, delivered[0]!, secret, later), RegistrationError);
  await confirmRegistrationOtp(db, identity, second.challengeId, delivered[1]!, secret, later);
  const student = await completeStudentRegistration(db, identity, 'Student', '+911234567890', later);
  assert.equal(student.email, 'registration@iitrpr.ac.in');
  await assert.rejects(requestRegistrationOtp(db, identity, sender, secret, later), RegistrationError);
  assert.equal((await db.student.findUniqueOrThrow({ where: { firebaseUid: identity.uid } })).whatsappNumber, '+911234567890');
});

test('student HTTP registration, scan and account-wide logout restriction', async () => {
  const uid = 'web-registration-test';
  const delivered: string[] = [];
  const secret = randomBytes(32);
  const directory = { async getUser(value: string) { return { uid: value, email: 'web@iitrpr.ac.in', disabled: false }; } };
  const deps = createPrismaDependencies(db, async (token) => ({ uid: token }), 'Asia/Kolkata');
  deps.registration = createRegistrationApi(db, directory, { async sendOtp(_email, code) { delivered.push(code); } }, secret);
  deps.student = createStudentApi(db);
  const origin = 'https://student.example';
  let notifications = 0;
  const app = createApp(deps, {
    allowedOrigins: [origin],
    onAdminDataChanged: () => notifications++,
    rateLimitStores: {
      network: new PostgresRateLimitStore(db, 'network'),
      failedAuth: new PostgresRateLimitStore(db, 'auth-failure'),
      authenticated: new PostgresRateLimitStore(db, 'identity'),
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const headers = { Authorization: `Bearer ${uid}`, 'Content-Type': 'application/json', Origin: origin };
  try {
    assert.equal((await fetch(`${base}/registration/otp`, { method: 'POST' })).status, 401);
    const request = await fetch(`${base}/registration/otp`, { method: 'POST', headers });
    assert.equal(request.status, 200);
    const challenge = await request.json() as { challengeId: string };
    assert.equal(delivered.length, 1);
    const verify = await fetch(`${base}/registration/verify`, { method: 'POST', headers, body: JSON.stringify({ challengeId: challenge.challengeId, code: delivered[0] }) });
    assert.equal(verify.status, 200);
    const invalidPhone = await fetch(`${base}/registration/complete`, { method: 'POST', headers, body: JSON.stringify({ name: 'Web Student', whatsappNumber: 'not a phone number' }) });
    assert.equal(invalidPhone.status, 400);
    const complete = await fetch(`${base}/registration/complete`, { method: 'POST', headers, body: JSON.stringify({ name: 'Web Student', whatsappNumber: '+911234567893' }) });
    assert.equal(complete.status, 201);
    assert.equal(notifications, 1);
    const student = (await complete.json() as { student: { id: string } }).student;

    const open = await fetch(`${base}/student/device-sessions`, { method: 'POST', headers, body: JSON.stringify({ deviceId: randomUUID(), client: 'web' }) });
    assert.equal(open.status, 201);
    assert.deepEqual(await open.json(), { created: true, newDevice: false });
    const cookie = open.headers.get('set-cookie');
    assert.ok(cookie);
    assert.ok(cookie.includes('HttpOnly'));
    const cookieHeader = cookie.split(';')[0]!;
    const sessionHeaders = { ...headers, Cookie: cookieHeader };
    assert.equal((await fetch(`${base}/student/me`, { headers: sessionHeaders })).status, 200);

    const admin = await db.admin.create({ data: { firebaseUid: 'web-test-admin', email: 'web-admin@example.test' } });
    const course = await db.course.create({ data: { name: 'Web course' } });
    const session = await db.attendanceSession.create({ data: { courseId: course.id, attendanceDate: new Date('2026-01-01T00:00:00Z') } });
    await changeSessionStatus(db, session.id, admin.id, 'start');
    const qr = await issueSessionQr(db, session.id);
    const scan = await fetch(`${base}/student/attendance`, { method: 'POST', headers: sessionHeaders, body: JSON.stringify({ token: qr.token }) });
    assert.equal(scan.status, 201);
    assert.equal(notifications, 2);
    const withoutOrigin = await fetch(`${base}/student/logout`, { method: 'POST', headers: { Authorization: `Bearer ${uid}`, Cookie: cookieHeader } });
    assert.equal(withoutOrigin.status, 403);
    const blocked = await fetch(`${base}/student/logout`, { method: 'POST', headers: sessionHeaders });
    assert.equal(blocked.status, 423);
    assert.ok((await blocked.json() as { until?: string }).until);

    const second = await fetch(`${base}/student/device-sessions`, { method: 'POST', headers, body: JSON.stringify({ deviceId: randomUUID(), client: 'android' }) });
    const androidSession = await second.json() as { token: string; newDevice: boolean };
    assert.equal(androidSession.newDevice, true);
    assert.equal(notifications, 3);
    const androidToken = androidSession.token;
    const wrongStudent = await fetch(`${base}/student/me`, { headers: { Authorization: 'Bearer another-student', 'X-Device-Session': androidToken } });
    assert.equal(wrongStudent.status, 401);
    const androidLogout = await fetch(`${base}/student/logout`, { method: 'POST', headers: { Authorization: `Bearer ${uid}`, 'X-Device-Session': androidToken } });
    assert.equal(androidLogout.status, 423);
    await changeSessionStatus(db, session.id, admin.id, 'stop');
    await publishAttendance(db, session.id, admin.id);
    const history = await fetch(`${base}/student/history`, { headers: sessionHeaders });
    assert.equal((await history.json() as { history: unknown[] }).history.length, 1);
    assert.equal(await db.masterAttendance.count({ where: { studentId: student.id } }), 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('a concurrent logout and scan cannot both succeed', async () => {
  const admin = await db.admin.create({ data: { firebaseUid: 'race-admin', email: 'race-admin@example.test' } });
  const student = await db.student.create({ data: { firebaseUid: 'race-student', email: 'race@iitrpr.ac.in', name: 'Race Student', whatsappNumber: '+911234567894' } });
  const token = await createDeviceSession(db, student.firebaseUid, randomUUID());
  const device = await findDeviceSession(db, student.firebaseUid, token.token);
  const course = await db.course.create({ data: { name: 'Race course' } });
  const session = await db.attendanceSession.create({ data: { courseId: course.id, attendanceDate: new Date('2026-01-01T00:00:00Z') } });
  await changeSessionStatus(db, session.id, admin.id, 'start');
  const qr = await issueSessionQr(db, session.id);
  const results = await Promise.allSettled([markAttendance(db, student.id, device.id, qr.token), logoutDevice(db, student.id, device.id)]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const failure = results.find((result) => result.status === 'rejected');
  assert.ok(failure && failure.status === 'rejected' && (failure.reason instanceof StudentSessionError || failure.reason instanceof LogoutRestrictedError));
});

test('Firebase Auth emulator signs up a student through the real token verifier', { skip: !process.env.FIREBASE_AUTH_EMULATOR_HOST }, async () => {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19099', 'Integration tests may only use the designated local emulator');
  const firebase = initializeApp({ projectId: 'demo-attendance' }, `integration-${randomUUID()}`);
  const auth = getAuth(firebase);
  const email = `emulator-${randomUUID()}@iitrpr.ac.in`;
  const signup = await fetch('http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'TestOnlyPassword123!', returnSecureToken: true }),
  });
  assert.equal(signup.status, 200);
  const firebaseUser = await signup.json() as { idToken: string; localId: string };
  const delivered: string[] = [];
  const deps = createPrismaDependencies(db, firebaseTokenVerifier(auth), 'Asia/Kolkata');
  deps.registration = createRegistrationApi(db, auth, { async sendOtp(_email, code) { delivered.push(code); } }, randomBytes(32));
  deps.student = createStudentApi(db);
  const app = createApp(deps);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const headers = { Authorization: `Bearer ${firebaseUser.idToken}`, 'Content-Type': 'application/json' };
  try {
    const request = await fetch(`${base}/registration/otp`, { method: 'POST', headers });
    assert.equal(request.status, 200);
    const challenge = await request.json() as { challengeId: string };
    assert.equal((await fetch(`${base}/registration/verify`, { method: 'POST', headers, body: JSON.stringify({ challengeId: challenge.challengeId, code: delivered[0] }) })).status, 200);
    assert.equal((await fetch(`${base}/registration/complete`, { method: 'POST', headers, body: JSON.stringify({ name: 'Emulator Student', whatsappNumber: '+911234567895' }) })).status, 201);
    assert.equal((await db.student.findUniqueOrThrow({ where: { firebaseUid: firebaseUser.localId } })).email, email);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import EmbeddedPostgres from 'embedded-postgres';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../dist/http/app.js';
import { createPrismaDependencies } from '../dist/http/prisma-dependencies.js';
import { createStudentApi } from '../dist/student/api.js';
import { PostgresRateLimitStore } from '../dist/http/postgres-rate-limit-store.js';
import { createDeviceSession } from '../dist/student/device-session.js';
import { changeSessionStatus } from '../dist/attendance/change-session-status.js';
import { issueSessionQr } from '../dist/attendance/issue-session-qr.js';

// This diagnostic always creates a new local database. It never connects to the
// configured application database, Firebase, or SMTP, and sends no real email.
const require = createRequire(import.meta.url);
const count = 300;
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'attendance-load-test-'));
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') return reject(new Error('Cannot allocate test port'));
    server.close((error) => error ? reject(error) : resolve(address.port));
  });
});
const password = randomBytes(24).toString('hex');
const databaseUrl = `postgresql://attendance_load_test:${password}@127.0.0.1:${port}/attendance_load_test?schema=public`;
const postgres = new EmbeddedPostgres({
  databaseDir: join(temporaryDirectory, 'data'),
  user: 'attendance_load_test', password, port, persistent: false,
  initdbFlags: ['--no-locale', '--encoding=UTF8'],
  postgresFlags: ['-h', '127.0.0.1'],
  onLog: () => {}, onError: () => {},
});
let started = false;
let db;

async function runScenario(name, deps, adminId, courseId, tokens, options) {
  const session = await db.attendanceSession.create({ data: { courseId, attendanceDate: new Date('2026-01-01T00:00:00Z') } });
  await changeSessionStatus(db, session.id, adminId, 'start');
  const app = createApp(deps, options);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const apiPort = server.address().port;
  try {
    const qr = await issueSessionQr(db, session.id);
    const start = performance.now();
    // API errors are counted by status below; they can contain noisy details.
    const originalError = console.error;
    const responses = new Array(count);
    try {
      console.error = () => {};
      let next = 0;
      await Promise.all(Array.from({ length: 30 }, async () => {
        while (next < tokens.length) {
          const index = next++;
          const { uid, token } = tokens[index];
          try {
            const response = await fetch(`http://127.0.0.1:${apiPort}/v1/student/attendance`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${uid}`, 'X-Device-Session': token, 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: qr.token }),
              signal: AbortSignal.timeout(20_000),
            });
            await response.arrayBuffer();
            responses[index] = response.status;
          } catch (error) {
            responses[index] = `connection_${error?.cause?.code ?? error?.name ?? 'error'}`;
          }
        }
      }));
    } finally {
      console.error = originalError;
    }
    const statuses = Object.fromEntries([...new Set(responses)].sort().map((status) => [status, responses.filter((item) => item === status).length]));
    const recorded = await db.sessionAttendance.count({ where: { sessionId: session.id } });
    console.log(JSON.stringify({ scenario: name, requests: count, concurrentClients: 30, statuses, recorded, elapsedMs: Math.round(performance.now() - start) }));
    return responses.every((status) => status === 201) && recorded === count;
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

try {
  await postgres.initialise();
  await postgres.start();
  started = true;
  await postgres.createDatabase('attendance_load_test');
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  const migrate = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: process.cwd(), env, stdio: 'ignore' });
  if (migrate.status !== 0) throw new Error('Could not migrate the isolated test database.');
  db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const admin = await db.admin.create({ data: { firebaseUid: 'load-admin', email: 'load-admin@example.test' } });
  const course = await db.course.create({ data: { name: 'Local load test' } });
  await db.student.createMany({ data: Array.from({ length: count }, (_, i) => ({
    firebaseUid: `load-student-${i}`, email: `load-student-${i}@iitrpr.ac.in`, name: `Test ${i}`, whatsappNumber: '+910000000000',
  })) });
  const tokens = [];
  for (let i = 0; i < count; i += 10) {
    tokens.push(...await Promise.all(Array.from({ length: Math.min(10, count - i) }, async (_, offset) => {
      const uid = `load-student-${i + offset}`;
      return { uid, token: (await createDeviceSession(db, uid, randomUUID())).token };
    })));
  }
  const deps = createPrismaDependencies(db, async (token) => {
    if (!/^load-student-\d+$/.test(token)) throw new Error('Unknown test identity');
    return { uid: token };
  }, 'Asia/Kolkata');
  deps.student = createStudentApi(db);
  const passed = await runScenario('shared_rate_limits', deps, admin.id, course.id, tokens, {
    rateLimitStores: {
      network: new PostgresRateLimitStore(db, 'network'),
      failedAuth: new PostgresRateLimitStore(db, 'auth-failure'),
      authenticated: new PostgresRateLimitStore(db, 'identity'),
    },
  });
  if (!passed) process.exitCode = 1;
} finally {
  await db?.$disconnect();
  if (started) await postgres.stop();
  await rm(temporaryDirectory, { recursive: true, force: true });
}

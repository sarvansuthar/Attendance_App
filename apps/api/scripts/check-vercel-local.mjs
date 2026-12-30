import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';

// This check creates a separate local database and uses dummy Firebase and mail
// settings. It does not access the configured Supabase or Firebase projects.
const require = createRequire(import.meta.url);
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'attendance-vercel-check-'));
async function reservePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('Cannot allocate test port'));
      server.close((error) => error ? reject(error) : resolvePort(address.port));
    });
  });
}
const dbPort = await reservePort();
let publicPort = await reservePort();
while (publicPort === dbPort) publicPort = await reservePort();
const password = randomBytes(24).toString('hex');
const databaseUrl = `postgresql://attendance_vercel_test:${password}@127.0.0.1:${dbPort}/attendance_vercel_test?schema=public`;
const postgres = new EmbeddedPostgres({
  databaseDir: join(temporaryDirectory, 'data'),
  user: 'attendance_vercel_test', password, port: dbPort, persistent: false,
  initdbFlags: ['--no-locale', '--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'],
  onLog: () => {}, onError: () => {},
});
let started = false;
let dev;
let exited;
try {
  await postgres.initialise();
  await postgres.start();
  started = true;
  await postgres.createDatabase('attendance_vercel_test');
  const migrate = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: process.cwd(), env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'ignore',
  });
  if (migrate.status !== 0) throw new Error('Could not migrate the isolated test database.');

  const env = {
    PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? tmpdir(),
    USER: process.env.USER ?? '', SHELL: process.env.SHELL ?? '', LANG: process.env.LANG ?? 'en_US.UTF-8',
    NODE_ENV: 'development', DATABASE_URL: databaseUrl,
    FIREBASE_PROJECT_ID: 'demo-attendance', GOOGLE_APPLICATION_CREDENTIALS: '', FIREBASE_SERVICE_ACCOUNT_JSON: '',
    FIREBASE_AUTH_EMULATOR_HOST: '', ATTENDANCE_TIME_ZONE: 'Asia/Kolkata', CORS_ORIGINS: `http://127.0.0.1:${publicPort}`,
    API_HOST: '127.0.0.1', API_PORT: '4000', REGISTRATION_ENABLED: 'false', OTP_SECRET_HEX: '',
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASSWORD: '', SMTP_FROM: '', INITIAL_ADMIN_EMAIL: '', INITIAL_ADMIN_PASSWORD: '', INITIAL_ADMIN_UID: '',
    NEXT_PUBLIC_API_BASE_URL: '', NEXT_PUBLIC_FIREBASE_API_KEY: 'local-test',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'localhost', NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-attendance',
  };
  dev = spawn('npx', ['--yes', 'vercel@latest', 'dev', '--local', '--listen', `127.0.0.1:${publicPort}`], {
    cwd: resolve(process.cwd(), '../..'), env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  dev.stdout.resume();
  dev.stderr.resume();
  exited = new Promise((resolveExit) => dev.once('exit', resolveExit));
  let ready = false;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && dev.exitCode === null) {
    try {
      const response = await fetch(`http://127.0.0.1:${publicPort}/v1/student/me`, { signal: AbortSignal.timeout(3000) });
      if (response.status === 401 && (await response.json()).error === 'Authentication required') { ready = true; break; }
    } catch { /* The local services may still be starting. */ }
    await delay(500);
  }
  if (!ready) throw new Error('The local Vercel API did not become ready.');
  const page = await fetch(`http://127.0.0.1:${publicPort}/student`, { signal: AbortSignal.timeout(30_000) });
  if (page.status !== 200) throw new Error(`The local student page returned HTTP ${page.status}.`);
  await page.arrayBuffer();
  console.log('Local Vercel routing passed: student page 200, protected API 401.');
} finally {
  if (dev?.pid && dev.exitCode === null) {
    try { process.kill(-dev.pid, 'SIGTERM'); } catch { dev.kill(); }
    await Promise.race([exited, delay(3000)]);
  }
  if (started) await postgres.stop();
  await rm(temporaryDirectory, { recursive: true, force: true });
}

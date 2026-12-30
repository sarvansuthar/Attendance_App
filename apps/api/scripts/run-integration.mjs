import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import EmbeddedPostgres from 'embedded-postgres';
import { PrismaClient } from '@prisma/client';

const require = createRequire(import.meta.url);
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'attendance-db-test-'));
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
const databaseUrl = `postgresql://attendance_test:${password}@127.0.0.1:${port}/attendance_test?schema=public`;
const postgres = new EmbeddedPostgres({
  databaseDir: join(temporaryDirectory, 'data'),
  user: 'attendance_test', password, port, persistent: false,
  initdbFlags: ['--no-locale', '--encoding=UTF8'],
  postgresFlags: ['-h', '127.0.0.1'],
  onLog: () => {},
  onError: (message) => console.error(message),
});
let started = false;
try {
  await postgres.initialise();
  await postgres.start();
  started = true;
  await postgres.createDatabase('attendance_test');
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  // Simulate Supabase's public-facing roles and broad default table grants.
  const bootstrap = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    await bootstrap.$executeRawUnsafe('CREATE ROLE anon NOLOGIN');
    await bootstrap.$executeRawUnsafe('CREATE ROLE authenticated NOLOGIN');
    await bootstrap.$executeRawUnsafe('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated');
    await bootstrap.$executeRawUnsafe('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC');
  } finally {
    await bootstrap.$disconnect();
  }
  const migrate = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: process.cwd(), env, stdio: 'inherit' });
  if (migrate.status !== 0) throw migrate.error ?? new Error('Database migration failed');
  const tests = spawnSync(process.execPath, ['--test', 'dist/integration/database.integration.js'], { cwd: process.cwd(), env, stdio: 'inherit' });
  if (tests.status !== 0) throw tests.error ?? new Error('PostgreSQL integration tests failed');
} finally {
  if (started) await postgres.stop();
  await rm(temporaryDirectory, { recursive: true, force: true });
}

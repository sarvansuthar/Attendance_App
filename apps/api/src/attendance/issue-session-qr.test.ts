import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { issueSessionQr, AttendanceSessionNotActiveError } from './issue-session-qr.js';
import { isQrTokenValid } from './qr-token.js';

test('persists only a token digest for an active session', async () => {
  let saved: { sessionId: string; digest: string; expiresAt: Date } | undefined;
  const db = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>) {
      return fn({
        attendanceSession: { async updateMany() { return { count: 1 }; } },
        qrToken: { async create(args: { data: NonNullable<typeof saved> }) { saved = args.data; } },
      });
    },
  } as unknown as PrismaClient;
  const result = await issueSessionQr(db, 'session');
  assert.ok(saved);
  assert.notEqual(saved.digest, result.token);
  assert.equal(saved.sessionId, 'session');
  assert.equal(isQrTokenValid(result.token, saved), true);
});

test('refuses to issue a token after a session is stopped', async () => {
  const db = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>) {
      return fn({
        attendanceSession: {
          async updateMany() { return { count: 0 }; },
          async findUnique() { return { id: 'session' }; },
        },
      });
    },
  } as unknown as PrismaClient;
  await assert.rejects(issueSessionQr(db, 'session'), AttendanceSessionNotActiveError);
});

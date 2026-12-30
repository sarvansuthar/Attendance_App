import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import {
  AttendanceSessionNotFoundError,
  AttendanceSessionNotStoppedError,
  publishAttendance,
} from './publish.js';

type Status = 'CREATED' | 'ACTIVE' | 'STOPPED' | 'PUBLISHED' | 'DELETED';
type Entry = { studentId: string; markedAt: Date };
type State = {
  status: Status | null;
  publishedAt: Date | null;
  pending: Entry[];
  master: Array<Entry & { sessionId: string; publishedAt: Date }>;
  audits: Array<{ adminId: string; action: string; targetId: string; details: { presentCount: number } }>;
};

// A transactional test double verifies application behavior and rollback paths;
// it does not replace PostgreSQL tests for constraints or concurrent requests.
function makeDatabase(initial: State, failAudit = false) {
  let state = structuredClone(initial);
  const prisma = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const draft = structuredClone(state);
      const tx = {
        attendanceSession: {
          async updateMany(args: { where: { id: string; status: Status }; data: { status: Status; publishedAt: Date } }) {
            if (args.where.id !== 'session-1' || draft.status !== args.where.status) return { count: 0 };
            draft.status = args.data.status;
            draft.publishedAt = args.data.publishedAt;
            return { count: 1 };
          },
          async findUnique(args: { where: { id: string } }) {
            return args.where.id === 'session-1' && draft.status ? { status: draft.status } : null;
          },
        },
        sessionAttendance: { async findMany() { return draft.pending; } },
        masterAttendance: {
          async createMany(args: { data: State['master'] }) {
            draft.master.push(...args.data);
            return { count: args.data.length };
          },
        },
        auditLog: {
          async create(args: { data: State['audits'][number] }) {
            if (failAudit) throw new Error('audit failed');
            draft.audits.push(args.data);
            return args.data;
          },
        },
      };
      const result = await fn(tx);
      state = draft;
      return result;
    },
  } as unknown as PrismaClient;
  return { prisma, state: () => state };
}

function initialState(status: Status | null = 'STOPPED'): State {
  return {
    status,
    publishedAt: null,
    pending: [{ studentId: 'student-1', markedAt: new Date('2026-01-01T10:00:00Z') }],
    master: [],
    audits: [],
  };
}

test('publishes present records and an audit entry once', async () => {
  const db = makeDatabase(initialState());
  const now = new Date('2026-01-01T11:00:00Z');
  assert.equal(await publishAttendance(db.prisma, 'session-1', 'admin-1', now), 'published');
  assert.equal(db.state().status, 'PUBLISHED');
  assert.equal(db.state().master.length, 1);
  assert.deepEqual(db.state().master[0], { sessionId: 'session-1', ...initialState().pending[0], publishedAt: now });
  assert.deepEqual(db.state().audits[0]?.details, { presentCount: 1 });
  assert.equal(await publishAttendance(db.prisma, 'session-1', 'admin-1', now), 'already-published');
  assert.equal(db.state().master.length, 1);
  assert.equal(db.state().audits.length, 1);
});

test('does not publish an active or missing session', async () => {
  const active = makeDatabase(initialState('ACTIVE'));
  await assert.rejects(publishAttendance(active.prisma, 'session-1', 'admin-1'), AttendanceSessionNotStoppedError);
  const missing = makeDatabase(initialState(null));
  await assert.rejects(publishAttendance(missing.prisma, 'session-1', 'admin-1'), AttendanceSessionNotFoundError);
  assert.equal(active.state().master.length, 0);
});

test('rolls back publication when the audit write fails', async () => {
  const db = makeDatabase(initialState(), true);
  await assert.rejects(publishAttendance(db.prisma, 'session-1', 'admin-1'), /audit failed/);
  assert.equal(db.state().status, 'STOPPED');
  assert.deepEqual(db.state().master, []);
  assert.deepEqual(db.state().audits, []);
});

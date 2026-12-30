import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { changeSessionStatus } from './change-session-status.js';
import { InvalidSessionTransitionError, type SessionStatus } from './session.js';

function database(initial: SessionStatus, failAudit = false) {
  let status = initial;
  let auditCount = 0;
  const prisma = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>) {
      let draft = status;
      let draftAudits = auditCount;
      const result = await fn({
        attendanceSession: {
          async updateMany(args: { where: { status: { in: SessionStatus[] } }; data: { status: SessionStatus } }) {
            if (!args.where.status.in.includes(draft)) return { count: 0 };
            draft = args.data.status;
            return { count: 1 };
          },
          async findUnique() { return { status: draft }; },
        },
        auditLog: { async create() { if (failAudit) throw new Error('audit failed'); draftAudits++; } },
      });
      status = draft;
      auditCount = draftAudits;
      return result;
    },
  } as unknown as PrismaClient;
  return { prisma, status: () => status, auditCount: () => auditCount };
}

test('starts, stops and deletes a session with an audit for each transition', async () => {
  const db = database('CREATED');
  assert.equal(await changeSessionStatus(db.prisma, 'session', 'admin', 'start'), 'ACTIVE');
  assert.equal(await changeSessionStatus(db.prisma, 'session', 'admin', 'stop'), 'STOPPED');
  assert.equal(await changeSessionStatus(db.prisma, 'session', 'admin', 'delete'), 'DELETED');
  assert.equal(db.auditCount(), 3);
});

test('does not transition a published session or commit when auditing fails', async () => {
  const published = database('PUBLISHED');
  await assert.rejects(changeSessionStatus(published.prisma, 'session', 'admin', 'delete'), InvalidSessionTransitionError);
  const brokenAudit = database('CREATED', true);
  await assert.rejects(changeSessionStatus(brokenAudit.prisma, 'session', 'admin', 'start'), /audit failed/);
  assert.equal(brokenAudit.status(), 'CREATED');
});

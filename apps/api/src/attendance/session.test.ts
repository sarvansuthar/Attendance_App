import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canAcceptAttendance,
  InvalidSessionTransitionError,
  sessionStatuses,
  transitionSession,
  type SessionAction,
  type SessionStatus,
} from './session.js';

test('a session follows the required lifecycle and publishing can be retried', () => {
  assert.equal(transitionSession('CREATED', 'start'), 'ACTIVE');
  assert.equal(transitionSession('ACTIVE', 'stop'), 'STOPPED');
  assert.equal(transitionSession('STOPPED', 'publish'), 'PUBLISHED');
  assert.equal(transitionSession('PUBLISHED', 'publish'), 'PUBLISHED');
});

test('only active sessions accept attendance', () => {
  for (const status of sessionStatuses) {
    assert.equal(canAcceptAttendance(status), status === 'ACTIVE');
  }
});

test('only unpublished sessions can be deleted', () => {
  for (const status of ['CREATED', 'ACTIVE', 'STOPPED'] as const) {
    assert.equal(transitionSession(status, 'delete'), 'DELETED');
  }
  for (const status of ['PUBLISHED', 'DELETED'] as const) {
    assert.throws(() => transitionSession(status, 'delete'), InvalidSessionTransitionError);
  }
});

test('unsupported state transitions are rejected', () => {
  const allowed = new Set([
    'CREATED:start', 'ACTIVE:stop', 'STOPPED:publish', 'PUBLISHED:publish',
    'CREATED:delete', 'ACTIVE:delete', 'STOPPED:delete',
  ]);
  const actions: SessionAction[] = ['start', 'stop', 'publish', 'delete'];
  for (const status of sessionStatuses as readonly SessionStatus[]) {
    for (const action of actions) {
      if (!allowed.has(`${status}:${action}`)) {
        assert.throws(() => transitionSession(status, action), InvalidSessionTransitionError);
      }
    }
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseServiceAccount } from './credentials.js';

test('reads a matching service account without exposing private configuration', () => {
  const raw = JSON.stringify({ project_id: 'attendance-test', client_email: 'service@example.test', private_key: 'test-key' });
  assert.deepEqual(parseServiceAccount(raw, 'attendance-test'), {
    projectId: 'attendance-test', clientEmail: 'service@example.test', privateKey: 'test-key',
  });
  for (const invalid of ['not-json', '{}', JSON.stringify({ project_id: 'other', client_email: 'service@example.test', private_key: 'test-key' })]) {
    assert.throws(() => parseServiceAccount(invalid, 'attendance-test'), /^Error: Firebase service account configuration is invalid$/);
  }
});

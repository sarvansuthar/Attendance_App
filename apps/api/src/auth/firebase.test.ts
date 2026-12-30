import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firebaseTokenVerifier } from './firebase.js';

test('Firebase verification checks revoked tokens', async () => {
  let checked: boolean | undefined;
  const verify = firebaseTokenVerifier({
    async verifyIdToken(token, checkRevoked) {
      assert.equal(token, 'id-token');
      checked = checkRevoked;
      return { uid: 'firebase-uid' };
    },
  });
  assert.deepEqual(await verify('id-token'), { uid: 'firebase-uid' });
  assert.equal(checked, true);
});

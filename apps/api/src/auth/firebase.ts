interface FirebaseAuthVerifier {
  verifyIdToken(token: string, checkRevoked?: boolean): Promise<{ uid: string }>;
}

/** Firebase Admin verifies signature, issuer, audience, expiry and revocation. */
export function firebaseTokenVerifier(auth: FirebaseAuthVerifier) {
  return async (token: string): Promise<{ uid: string }> => {
    const identity = await auth.verifyIdToken(token, true);
    return { uid: identity.uid };
  };
}

# System architecture

## Clients and backend

The admin and student web portals use Next.js, TypeScript, and Tailwind CSS. The Android student app uses Kotlin and Jetpack Compose. All three use the same Express REST API and PostgreSQL database through Prisma. Firebase Authentication establishes identity; the API enforces application authorization, device sessions, attendance, and logout rules. Socket.IO sends change notifications to authenticated administrators.

Student registration uses a separate numeric email OTP sent through SMTP, bound to a Firebase UID and the current institute email. Successful verification is stored in PostgreSQL and does not change Firebase's `emailVerified` flag. A student profile stores the institute email, name, and WhatsApp number. The normal administrator seed command requires an existing Firebase user with a verified email. A trusted operator has also provisioned a temporary bootstrap administrator with a non-deliverable, unverified login; it cannot receive recovery emails and must be replaced before production.

## Attendance flow

An administrator creates and starts a course session. The API issues random QR tokens with five-second expiry; only token digests are stored. A student sends a scanned token with a Firebase ID token and an active application device session. The backend checks the active session, token, and duplicate attendance, then records a pending present entry and a 15-minute account-wide logout deadline in one transaction. No course enrollment is needed.

The administrator stops the session, reviews the pending list, and publishes it. Publication transfers present records to master attendance transactionally and idempotently. Published records cannot be changed through the API. No absent records are created. All students are assumed to be in all courses; the percentage denominator's treatment of sessions published before registration remains undecided, so percentages are not yet exposed.

The logout endpoint checks the deadline on the server across devices and serializes logout with scans. Client storage may still be cleared, Firebase tokens may expire, or an administrator may revoke credentials; the application cannot force a device or Firebase session to remain signed in. Device IDs are client-generated identifiers, not hardware fingerprints. A new ID after a previously seen device is flagged for admin review, but it is not proof of suspicious activity and does not block access.

## Implementation and testing

The API supports student signup, device sessions, scanning, admin course/session management, student search, report filtering, and Excel/PDF export. The web portals are connected to it. The Android source includes the matching student flows and Google Play Services code scanner. A debug APK has been built, but it still needs a reachable HTTPS backend and device testing.

Unit and HTTP tests cover core business rules. Isolated PostgreSQL integration tests cover migrations, registration, concurrent scans and logout, and publishing rollback. A Firebase Auth emulator test covers the real token verifier and signup flow when an emulator is configured. Local browser testing has exercised student signup and the admin session/publishing workflow. The real Firebase project's password sign-in and backend token verification have been checked. A real OTP was received in Spam; inbox placement, Android camera scanning, and complete device flows still need testing.

## Decisions awaiting confirmation

- Whether published sessions from before a student registers count toward that student's attendance percentages.
- Whether a WhatsApp number must be verified or unique.
- Whether manually adding a present record during admin correction should start the logout restriction. Only removal of pending records is implemented.
- The final device-risk rules, retention policy, and response to suspicious signals.
- Administrative roles beyond the provisioned administrator and who may manage them.

## Deployment considerations

Use HTTPS, same-site web/API hosting or a reverse proxy for browser cookies, protected secrets, database backups, monitoring, and retention rules. The database migrations enable row-level security and remove public-role table grants so Supabase's public data API cannot directly access attendance data. The backend uses a trusted database role. Vercel uses PostgreSQL-backed rate-limit counters shared across instances; the standalone server uses per-process memory counters and needs a shared store if run with multiple instances. Vercel builds use the existing ten-second dashboard polling rather than process-local Socket.IO events. Firebase, SMTP, and the Android app require project-specific configuration. See the [setup instructions](../README.md) and [API reference](api.md).

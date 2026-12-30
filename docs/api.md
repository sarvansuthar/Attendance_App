# API reference

The API uses JSON under `/v1`, Firebase ID tokens in `Authorization: Bearer <token>`, and server-side role checks. The `/admin` routes also require a provisioned administrator; student routes require a registered student and an active device session. All responses are marked `Cache-Control: no-store`.

## Registration

Student signup first creates a Firebase Email/Password user. The server independently looks up the current Firebase email and accepts only `@iitrpr.ac.in`. The email OTP proves mailbox ownership for the application; its verification is stored in PostgreSQL and does **not** set Firebase's `emailVerified` field. The student profile is created only after successful OTP verification.

| Method | Path | Operation |
| --- | --- | --- |
| POST | `/v1/registration/otp` | Send a six-digit code; returns `challengeId` and `expiresAt`. |
| POST | `/v1/registration/verify` | Verify `{ "challengeId": "...", "code": "123456" }`. |
| POST | `/v1/registration/complete` | Create the profile with `{ "name": "...", "whatsappNumber": "..." }`. |

Codes expire after 10 minutes, have five incorrect attempts, and may be resent after 60 seconds. The WhatsApp number must have 7–15 digits, with an optional leading `+` and ordinary separators; verification and uniqueness are not enforced. SMTP configuration is required and registration is disabled by default.

## Student

| Method | Path | Operation |
| --- | --- | --- |
| POST | `/v1/student/device-sessions` | Open a session with `{ "deviceId": "<uuid>", "client": "web" }` or `"android"`. Web gets an HttpOnly cookie; Android gets a device token in the response. |
| GET | `/v1/student/me` | Read the student profile and logout deadline. |
| GET | `/v1/student/history` | Read the student's published present records. |
| POST | `/v1/student/attendance` | Mark attendance with `{ "token": "<qr token>" }`; the server validates the session, token, device, and duplicate attendance. |
| POST | `/v1/student/logout` | Revoke this device session; returns HTTP 423 with `until` while the account-wide restriction is active. |

Send the Android device token in `X-Device-Session` alongside the Firebase ID token. Web requests include the session cookie; state-changing cookie requests also require an allowed `Origin`. Firebase credentials are verified on each request. Android device tokens are stored in the Android Keystore-backed session store; web session cookies are `HttpOnly` and `SameSite=Lax` and are `Secure` in production mode.

## Administrator

| Method | Path | Operation |
| --- | --- | --- |
| GET | `/v1/admin/courses` | List courses. |
| GET | `/v1/admin/courses/:courseId` | View a course. |
| POST | `/v1/admin/courses` | Create a course using `{ "name": "..." }`. |
| PATCH | `/v1/admin/courses/:courseId` | Update `name` and/or `active`. |
| GET | `/v1/admin/sessions` | List sessions and present counts. |
| GET | `/v1/admin/sessions/:sessionId` | Review a session and its present students. |
| POST | `/v1/admin/sessions` | Create a session with `{ "courseId": "...", "date": "YYYY-MM-DD" }`. |
| POST | `/v1/admin/sessions/:sessionId/start` | Start a created session. |
| POST | `/v1/admin/sessions/:sessionId/stop` | Stop an active session. |
| POST | `/v1/admin/sessions/:sessionId/delete` | Soft-delete an unpublished session. |
| POST | `/v1/admin/sessions/:sessionId/qr` | Issue a five-second token for an active session. |
| DELETE | `/v1/admin/sessions/:sessionId/attendance/:studentId` | Remove a pending present record before publication. |
| POST | `/v1/admin/sessions/:sessionId/publish` | Publish present records transactionally and idempotently. |
| GET | `/v1/admin/students?search=...` | Search registered students by name or email. |
| GET | `/v1/admin/security/new-devices` | List sign-ins flagged by a new client-supplied device identifier. |
| GET | `/v1/admin/attendance` | Filter published records by `courseId`, `studentId`, `from`, `to`, `order`, and `status=PRESENT`. |
| GET | `/v1/admin/attendance/export.xlsx` | Download an Excel report with the same filters. |
| GET | `/v1/admin/attendance/export.pdf` | Download a PDF report with the same filters. |

Dates are interpreted using `ATTENDANCE_TIME_ZONE`; invalid and future attendance dates are rejected. Reports are limited to 10,000 records per request. Exports and administrative changes are audited. Socket.IO sends authenticated administrators invalidation events, with polling as a fallback; clients fetch the updated data through authorized REST endpoints.

## Deployment status

The development server has Firebase token revocation checks, exact CORS origins, security headers, and a per-process in-memory rate limiter. The database migrations enable row-level security on application tables and remove grants to `PUBLIC` and Supabase's `anon` and `authenticated` roles. The trusted API database role must own the tables or have appropriate row-security bypass privileges. Production deployment still needs HTTPS termination, a shared rate-limit store, secure secrets, and operational hardening. Emulator-based tests do not replace testing a real Firebase project and SMTP provider.

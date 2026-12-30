# Attendance management system

An attendance system with an admin web portal, a student web portal, a Kotlin Android student app, and one Express API backed by PostgreSQL. See the [requirements](srs.txt), [architecture notes](docs/architecture.md), and [API reference](docs/api.md).

The chosen Firebase Spark plan and class-size limits are recorded in [limitations.txt](limitations.txt).

## What is implemented

- Students register using an `@iitrpr.ac.in` email, a numeric email OTP, and a WhatsApp mobile number. The number is collected but is not verified or required to be unique.
- Admins manage courses and sessions, display a QR code that expires after five seconds, review present records, publish attendance, search students, and export Excel or PDF reports.
- Student web and Android clients include sign-in, signup, QR scanning, published attendance history, and a server-enforced 15-minute logout restriction across the student's devices. The web portal shows attendance counts by course; an Android debug APK has been built but still needs a reachable HTTPS backend and device testing.
- All students may attend all courses. Only successful scans are recorded as present; no absence records or course enrollments are created.

This is a development implementation, not a deployed production service. The web and API flows have been exercised locally with a Firebase Auth emulator and a temporary database. A real Firebase project has also been checked for password sign-in and backend token verification. A real OTP was received in Spam; inbox placement still needs investigation. Android camera scanning and complete device flows still need testing. Attendance percentages remain pending until the rule for sessions published before a student registered is confirmed. Admins can remove pending records; manually adding one is not yet implemented. See the [architecture notes](docs/architecture.md) for the remaining decisions and deployment limitations.

## Prerequisites

- Node.js 24.12 or newer and npm.
- A PostgreSQL database.
- A Firebase project with Email/Password authentication enabled, a registered web app, and server-side application default credentials.
- An SMTP account that supports TLS if student registration is enabled.
- Android Studio, JDK 17 or newer, and the Android SDK for the optional Android build; see the [Android setup](apps/android/README.md).

## Local setup

1. Run `npm install` in this directory. Copy `apps/api/.env.example` to `apps/api/.env`; set `DATABASE_URL`, `FIREBASE_PROJECT_ID`, `GOOGLE_APPLICATION_CREDENTIALS`, `ATTENDANCE_TIME_ZONE`, and the exact browser origin in `CORS_ORIGINS`. Keep the database, SMTP, and service-account credentials private.
2. To enable student signup, set `REGISTRATION_ENABLED=true`, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`, and set `OTP_SECRET_HEX` to a private random value of at least 32 bytes encoded as hexadecimal. Generate one locally, for example with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Registration is disabled by default.
3. Run `npm run db:generate --workspace @attendance/api` and `npm run db:migrate --workspace @attendance/api`. Run `npm run build --workspace @attendance/api`.
4. Create an enabled Firebase administrator account with a verified email. Set its Firebase UID as `INITIAL_ADMIN_UID` in the API environment, then run `npm run db:seed-admin --workspace @attendance/api`. This is a trusted operator command; there is no public admin signup.
5. Start the API with `npm run start --workspace @attendance/api`. Copy `apps/web/.env.example` to `apps/web/.env.local` and set the Firebase web configuration and API URL. Run `npm run dev --workspace @attendance/web`, then open `http://localhost:3000`.

For this development setup, a trusted operator has provisioned a temporary administrator. Its login and password are stored in `apps/api/.env` as `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD`. Its `@example.invalid` email is a non-deliverable login identifier, remains unverified in Firebase, and cannot receive password-reset emails. Keep the file private and replace this bootstrap account with a verified administrator before production. The normal `db:seed-admin` command only provisions enabled Firebase accounts with verified email addresses.

For browser sessions, configure the API and web portal on the same site (for example, `localhost` for both during local development) or use a same-site reverse proxy. `CORS_ORIGINS` must contain the exact web origin. Camera scanning requires a secure browser context, such as HTTPS or localhost, and camera permission. The Android app requires an HTTPS API URL.

For Supabase, a TLS-protected session-pooler connection is suitable for the long-running API and Prisma migrations. The migrations enable row-level security and revoke table access from `PUBLIC`, `anon`, and `authenticated`; the trusted API database account must own the tables or be able to bypass row-level security. Students and administrators access the tables through the API, not directly through Supabase's public data API. Keep database credentials and any Supabase service credentials private.

## Firebase setup (Spark plan)

1. Sign in to the [Firebase console](https://console.firebase.google.com/), create or select the attendance project, and use the no-cost Spark plan.
2. In Authentication, enable the Email/Password sign-in provider. See [Firebase's instructions](https://firebase.google.com/docs/auth/web/password-auth).
3. Register a web app in the project and copy its configuration into `apps/web/.env.local`: set `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, and `NEXT_PUBLIC_FIREBASE_PROJECT_ID`. The web app configuration identifies the Firebase project; it is not a service-account private key. See [Firebase's web setup guide](https://firebase.google.com/docs/web/setup).
4. Set the same project ID as `FIREBASE_PROJECT_ID` in `apps/api/.env`. For local server access, configure application default credentials or set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON file stored outside the repository. Keep that file private and do not send it in chat. See [Firebase Admin SDK setup](https://firebase.google.com/docs/admin/setup).
5. Create or select an enabled Firebase account with a verified email for the first administrator. Set its UID as `INITIAL_ADMIN_UID` in `apps/api/.env`, then run the `db:seed-admin` command described above.
6. For Android, choose the final application ID, register that Android app with the same Firebase project, and follow the [Android setup](apps/android/README.md).

## Tests

Run `npm test` for the API and admin refresh tests, and `npm run build` for the API and web production builds. Run `npm run test:integration --workspace @attendance/api` for database integration tests using a temporary isolated PostgreSQL instance. The Firebase Auth emulator integration test is skipped unless `FIREBASE_AUTH_EMULATOR_HOST` points to a running local emulator; all other integration tests run without it.

Run `npm run test:load:local --workspace @attendance/api` to exercise 300 attendance requests from one network with up to 30 in flight. It creates and destroys an isolated local PostgreSQL database, uses test identities, and sends no emails. This is a local diagnostic, not a substitute for testing the deployed infrastructure, Firebase, campus network, and real devices.

Run `npm run test:vercel:local --workspace @attendance/api` to start Vercel Services locally with a temporary database and dummy Firebase and mail settings, then check the student page and protected API routing. The command uses the Vercel CLI through `npx` and does not deploy the app.

## Vercel preparation

The root `vercel.json` routes the Next.js portals and Express API under one domain using Vercel Services. Services are a Vercel beta. The function region is Singapore, matching the currently configured Supabase pooler's region; revisit this if the database moves. The Vercel build uses dashboard polling at ten-second intervals rather than process-local realtime notifications, and PostgreSQL-backed rate limits shared between instances. Local environment files and the Android project are excluded from source uploads by `.vercelignore`.

1. Create or select a Vercel project, then set the public Firebase web settings (`NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, and `NEXT_PUBLIC_FIREBASE_PROJECT_ID`). Leave `NEXT_PUBLIC_API_BASE_URL` unset so the Vercel build uses its own origin. Set `CORS_ORIGINS` to the exact HTTPS site origin, along with `FIREBASE_PROJECT_ID`, `ATTENDANCE_TIME_ZONE`, registration settings and SMTP settings. Store the full Firebase service account JSON as the **private** `FIREBASE_SERVICE_ACCOUNT_JSON` environment variable; do not use the local `GOOGLE_APPLICATION_CREDENTIALS` path on Vercel. Never put secrets in public variables or source files. Ensure **Enable access to System Environment Variables** is selected in the Vercel project so that the API receives `VERCEL=1` and uses the serverless configuration.
2. For runtime `DATABASE_URL`, use Supabase's TLS transaction-pooler connection and `pgbouncer=true`; keep the session-pooler connection for migrations. The shared-rate-limit migration has been applied to the currently configured Supabase database. Review and apply migrations separately for any other target database, and back it up first. Do not point preview deployments at production data without explicitly deciding to do so.
3. Provision a verified administrator, test signup, inbox delivery, cookies, attendance and expected class-size traffic against the deployed environment, and create a signed Android release APK with the public API URL. A local test does not establish production capacity. Vercel's first deployment of a new project uses the production environment even without `--prod`.

## Before deployment

Provide real Firebase, PostgreSQL, and SMTP configuration; use HTTPS for all clients; deploy the web and API on same-site domains or behind a reverse proxy; use a shared rate limiter and secure secret storage; configure backups, retention, and monitoring; and complete device, camera, email delivery, and Android build testing. Do not commit credentials or expose the current development server as a production deployment.

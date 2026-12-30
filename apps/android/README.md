# Android student app

This Kotlin and Jetpack Compose app implements student Email/Password signup and login, email OTP registration, WhatsApp number collection, QR attendance, published history and course counts, and the server-enforced logout restriction. QR scanning uses Google Play Services Code Scanner, so a compatible device with Google Play Services is required.

A debug APK is built at `app/build/outputs/apk/debug/app-debug.apk`. The APK needs an `ATTENDANCE_API_BASE_URL` at build time to sign in or mark attendance. Camera scanning, real email delivery, and actual device behavior still require testing. The debug APK uses a debug signing key and is not a release APK.

## Test with a local API

For a temporary test, connect the phone and computer to the same private Wi-Fi network. Install Node.js 24.12 or newer, OpenSSL, the Android SDK, and a suitable JDK, and configure the API as described in the [main README](../../README.md). Build the API after changing its code, then start the test from the Android directory:

```sh
npm run build --workspace @attendance/api --prefix ../..
node scripts/local-test.mjs
```

For an Android Studio emulator, use `node scripts/local-test.mjs --emulator` instead. The command starts a loopback API, serves it over HTTPS on the local network for a phone (or loopback for an emulator), and builds a debug APK configured for that address. Install the resulting APK and keep the command running while testing; press Ctrl+C to stop the servers. If the computer's network address changes, run the command and install the newly built APK again.

The test creates a private local certificate authority in the user's configuration directory. Its public certificate is trusted only by this debug build; the private keys remain on the computer, and release builds do not include the local trust configuration. This setup is intended for local testing; a release needs a deployed HTTPS backend.

## Setup

1. Install Android Studio, JDK 17 or newer, and the Android SDK, including the SDK platform matching `compileSdk` in `app/build.gradle.kts`.
2. The current application ID is `com.example.attendance`. A Firebase configuration for this development ID has been installed locally at `app/google-services.json`; do not commit it. Choose the final ID and register it with Firebase before release.
3. Start the configured shared API behind HTTPS. Supply the HTTPS API base URL as a Gradle property, for example:

   ```sh
   ./gradlew -PATTENDANCE_API_BASE_URL=https://api.example.org assembleDebug
   ```

   The URL must be reachable from the Android device. The app does not allow cleartext HTTP.
4. Install the resulting debug APK on a compatible device and test signup, OTP delivery, scanning, and the logout timer against a development environment.

Device session tokens are encrypted using Android Keystore-backed AES-GCM, and app backups are disabled. They are separate from Firebase credentials. See the [main README](../../README.md) for backend setup and current limitations.

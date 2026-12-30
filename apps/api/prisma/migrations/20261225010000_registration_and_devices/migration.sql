CREATE TABLE "RegistrationChallenge" (
    "id" UUID NOT NULL,
    "firebaseUid" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSentAt" TIMESTAMP(3) NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "verifiedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RegistrationChallenge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeviceSession" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "tokenDigest" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "DeviceSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RegistrationChallenge_firebaseUid_key" ON "RegistrationChallenge"("firebaseUid");
CREATE UNIQUE INDEX "DeviceSession_tokenDigest_key" ON "DeviceSession"("tokenDigest");
CREATE INDEX "DeviceSession_studentId_deviceId_idx" ON "DeviceSession"("studentId", "deviceId");
ALTER TABLE "DeviceSession" ADD CONSTRAINT "DeviceSession_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

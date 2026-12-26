ALTER TABLE "users" ADD COLUMN "totpEnrollmentHash" TEXT,
  ADD COLUMN "totpEnrollmentExpiresAt" TIMESTAMP(3);
ALTER TABLE "sessions" ADD COLUMN "operatorVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "operatorEnrollment" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "auth_policy" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "registrationEnabled" BOOLEAN NOT NULL DEFAULT true
);
INSERT INTO "auth_policy" ("id") VALUES (1);

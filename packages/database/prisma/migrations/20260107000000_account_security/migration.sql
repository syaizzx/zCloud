ALTER TABLE "users"
    ADD COLUMN "emailVerificationRequired" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "totpSecret" TEXT,
    ADD COLUMN "totpLastStep" INTEGER;

CREATE TABLE "email_verifications" (
    "tokenHash" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "email_verifications_expiresAt_idx" ON "email_verifications"("expiresAt");

ALTER TABLE "invoices" ADD COLUMN "provisioningAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "trial_claims" ADD COLUMN "provisioningAttempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "service_notices" ADD COLUMN "recovered" BOOLEAN NOT NULL DEFAULT false;
UPDATE "service_notices" SET "retryAt" = GREATEST("retryAt", "sentAt" + interval '6 hours')
WHERE "id" LIKE 'offline:%' AND "sentAt" IS NOT NULL;

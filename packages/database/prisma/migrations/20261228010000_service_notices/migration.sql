CREATE TABLE "service_notices" (
  "id" TEXT PRIMARY KEY,
  "firstSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retryAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3)
);
CREATE INDEX "service_notices_firstSeen_idx" ON "service_notices" ("firstSeen");

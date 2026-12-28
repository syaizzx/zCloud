ALTER TABLE "payments" ADD COLUMN "checkoutStartedAt" TIMESTAMP(3);
CREATE TABLE "capacity_revision" (
  "id" INTEGER PRIMARY KEY,
  "revision" BIGINT NOT NULL DEFAULT 0
);
INSERT INTO "capacity_revision" ("id") VALUES (1);

CREATE TABLE "login_limits" (
  "id" TEXT PRIMARY KEY,
  "attempts" INTEGER NOT NULL,
  "expires" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "login_limits_expires_idx" ON "login_limits" ("expires");

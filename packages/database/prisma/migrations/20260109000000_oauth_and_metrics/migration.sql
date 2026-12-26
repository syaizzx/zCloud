CREATE TABLE "oauth_identities" (
  "provider" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("provider", "subject")
);
CREATE UNIQUE INDEX "oauth_identities_userId_provider_key" ON "oauth_identities" ("userId", "provider");

CREATE TABLE "oauth_flows" (
  "stateHash" TEXT PRIMARY KEY,
  "provider" TEXT NOT NULL,
  "verifier" TEXT NOT NULL,
  "intent" TEXT NOT NULL,
  "sessionId" TEXT,
  "trial" BOOLEAN NOT NULL DEFAULT false,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "oauth_flows_expiresAt_idx" ON "oauth_flows" ("expiresAt");

CREATE TABLE "resource_samples" (
  "series" TEXT NOT NULL,
  "sampledAt" TIMESTAMP(3) NOT NULL,
  "cpuMilli" DOUBLE PRECISION NOT NULL,
  "memoryMiB" DOUBLE PRECISION NOT NULL,
  PRIMARY KEY ("series", "sampledAt")
);
CREATE INDEX "resource_samples_sampledAt_idx" ON "resource_samples" ("sampledAt");
CREATE INDEX "payments_status_paidAt_idx" ON "payments" ("status", "paidAt");

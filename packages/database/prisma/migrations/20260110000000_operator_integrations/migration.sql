CREATE TABLE "auth_integrations" (
  "id" TEXT PRIMARY KEY CHECK ("id" IN ('smtp', 'google', 'github', 'discord')),
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "ciphertext" TEXT
);

-- Historical invoices predate snapshots. Never infer their end date from the current subscription.
ALTER TABLE "invoices" ADD COLUMN "activeUntil" TIMESTAMP(3);

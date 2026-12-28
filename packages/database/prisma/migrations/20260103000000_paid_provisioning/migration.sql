ALTER TABLE "orders"
    ADD COLUMN "purchasedCpuMilli" INTEGER,
    ADD COLUMN "purchasedMemoryMiB" INTEGER,
    ADD COLUMN "purchasedDurationDays" INTEGER;

ALTER TABLE "managed_instances" ADD COLUMN "subscriptionId" TEXT;
CREATE UNIQUE INDEX "managed_instances_subscriptionId_key" ON "managed_instances"("subscriptionId");
ALTER TABLE "managed_instances" ADD CONSTRAINT "managed_instances_subscriptionId_fkey"
    FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

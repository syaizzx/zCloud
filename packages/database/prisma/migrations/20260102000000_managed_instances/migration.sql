-- CreateTable
CREATE TABLE "managed_instances" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "engineId" TEXT NOT NULL,
    "engineIdentity" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "runtime" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "managed_instances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "managed_instances_engineIdentity_key" ON "managed_instances"("engineIdentity");

-- CreateIndex
CREATE INDEX "managed_instances_ownerId_idx" ON "managed_instances"("ownerId");

-- AddForeignKey
ALTER TABLE "managed_instances" ADD CONSTRAINT "managed_instances_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'ROLLED_BACK');

-- CreateEnum
CREATE TYPE "JobItemStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'SKIPPED', 'ROLLED_BACK');

-- CreateEnum
CREATE TYPE "JobType" AS ENUM ('PRICE_UPDATE', 'TAG_UPDATE', 'STATUS_UPDATE', 'INVENTORY_UPDATE', 'TEXT_REPLACE', 'METAFIELD_UPDATE', 'CUSTOM');

-- CreateTable
CREATE TABLE "BatchJob" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "jobType" "JobType" NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "totalItems" INTEGER NOT NULL DEFAULT 0,
    "processedItems" INTEGER NOT NULL DEFAULT 0,
    "failedItems" INTEGER NOT NULL DEFAULT 0,
    "config" JSONB,
    "filters" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BatchJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchJobItem" (
    "id" TEXT NOT NULL,
    "batchJobId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL DEFAULT 'Product',
    "resourceId" TEXT NOT NULL,
    "resourceTitle" TEXT,
    "status" "JobItemStatus" NOT NULL DEFAULT 'PENDING',
    "errorMessage" TEXT,
    "previousState" JSONB,
    "newState" JSONB,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BatchJobItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BatchJob_shop_status_idx" ON "BatchJob"("shop", "status");

-- CreateIndex
CREATE INDEX "BatchJob_shop_createdAt_idx" ON "BatchJob"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "BatchJobItem_batchJobId_status_idx" ON "BatchJobItem"("batchJobId", "status");

-- CreateIndex
CREATE INDEX "BatchJobItem_resourceId_idx" ON "BatchJobItem"("resourceId");

-- AddForeignKey
ALTER TABLE "BatchJobItem" ADD CONSTRAINT "BatchJobItem_batchJobId_fkey" FOREIGN KEY ("batchJobId") REFERENCES "BatchJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

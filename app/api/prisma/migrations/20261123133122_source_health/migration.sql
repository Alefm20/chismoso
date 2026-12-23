-- AlterTable
ALTER TABLE "JobSource" ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "lastError" TEXT;

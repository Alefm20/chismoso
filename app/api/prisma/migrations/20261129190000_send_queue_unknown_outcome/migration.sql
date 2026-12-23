-- AlterEnum
ALTER TYPE "QueuedSendStatus" ADD VALUE 'UNKNOWN_OUTCOME';

-- AlterTable
ALTER TABLE "QueuedSend" ADD COLUMN "sendingAt" TIMESTAMP(3);

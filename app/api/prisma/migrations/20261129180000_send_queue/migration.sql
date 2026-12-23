-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'SEND_QUEUE';

-- CreateEnum
CREATE TYPE "QueuedSendStatus" AS ENUM ('QUEUED', 'SENT', 'CANCELLED');

-- CreateTable
CREATE TABLE "QueuedSend" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "status" "QueuedSendStatus" NOT NULL DEFAULT 'QUEUED',
    "notBefore" TIMESTAMP(3) NOT NULL,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "approvalConsumed" BOOLEAN NOT NULL DEFAULT false,
    "lastError" TEXT,
    "cancelReason" TEXT,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QueuedSend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QueuedSend_draftId_key" ON "QueuedSend"("draftId");

-- CreateIndex
CREATE INDEX "QueuedSend_status_notBefore_idx" ON "QueuedSend"("status", "notBefore");

-- AddForeignKey
ALTER TABLE "QueuedSend" ADD CONSTRAINT "QueuedSend_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "OutreachDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

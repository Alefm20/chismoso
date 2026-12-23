-- CreateEnum
CREATE TYPE "OutreachTargetType" AS ENUM ('JOB_OPPORTUNITY', 'COMPANY_TARGET');

-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ApprovalChannel" AS ENUM ('DASHBOARD', 'CLI');

-- CreateEnum
CREATE TYPE "CommunicationEventType" AS ENUM ('SEND_ATTEMPT', 'SENT', 'DELIVERED', 'BOUNCED', 'REPLY_RECEIVED', 'ERROR');

-- CreateTable
CREATE TABLE "OutreachDraft" (
    "id" TEXT NOT NULL,
    "targetType" "OutreachTargetType" NOT NULL,
    "jobOpportunityId" TEXT,
    "companyTargetId" TEXT,
    "recipientChannelId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "attachments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "citedFactIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "citedEvidenceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "contentHash" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "DraftStatus" NOT NULL DEFAULT 'DRAFT',
    "previousVersionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutreachDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutreachApproval" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "approvedHash" TEXT NOT NULL,
    "approvedRecipient" TEXT NOT NULL,
    "approvedAttachments" JSONB NOT NULL,
    "channel" "ApprovalChannel" NOT NULL,
    "usedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutreachApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommunicationEvent" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "approvalId" TEXT,
    "type" "CommunicationEventType" NOT NULL,
    "providerMessageId" TEXT,
    "detail" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunicationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OutreachDraft_jobOpportunityId_idx" ON "OutreachDraft"("jobOpportunityId");

-- CreateIndex
CREATE INDEX "OutreachDraft_companyTargetId_idx" ON "OutreachDraft"("companyTargetId");

-- CreateIndex
CREATE INDEX "OutreachDraft_status_idx" ON "OutreachDraft"("status");

-- CreateIndex
CREATE INDEX "OutreachApproval_draftId_idx" ON "OutreachApproval"("draftId");

-- CreateIndex
CREATE INDEX "CommunicationEvent_draftId_idx" ON "CommunicationEvent"("draftId");

-- AddForeignKey
ALTER TABLE "OutreachDraft" ADD CONSTRAINT "OutreachDraft_jobOpportunityId_fkey" FOREIGN KEY ("jobOpportunityId") REFERENCES "JobOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachDraft" ADD CONSTRAINT "OutreachDraft_companyTargetId_fkey" FOREIGN KEY ("companyTargetId") REFERENCES "CompanyTarget"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachDraft" ADD CONSTRAINT "OutreachDraft_recipientChannelId_fkey" FOREIGN KEY ("recipientChannelId") REFERENCES "ContactChannel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachDraft" ADD CONSTRAINT "OutreachDraft_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "OutreachDraft"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachApproval" ADD CONSTRAINT "OutreachApproval_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "OutreachDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunicationEvent" ADD CONSTRAINT "CommunicationEvent_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "OutreachDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunicationEvent" ADD CONSTRAINT "CommunicationEvent_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "OutreachApproval"("id") ON DELETE SET NULL ON UPDATE CASCADE;

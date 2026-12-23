-- CreateEnum
CREATE TYPE "InterviewType" AS ENUM ('VIDEO', 'PHONE', 'ONSITE', 'OTHER');

-- CreateEnum
CREATE TYPE "InterviewStatus" AS ENUM ('SCHEDULED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InterviewProposalStatus" AS ENUM ('PENDING', 'CONFIRMED', 'DISCARDED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'INTERVIEW';

-- CreateTable
CREATE TABLE "Interview" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "timeZone" TEXT NOT NULL,
    "durationMin" INTEGER NOT NULL,
    "type" "InterviewType" NOT NULL,
    "meetingUrl" TEXT,
    "address" TEXT,
    "interviewerName" TEXT,
    "interviewerRole" TEXT,
    "interviewerEmail" TEXT,
    "round" TEXT,
    "notes" TEXT,
    "prepNotes" TEXT,
    "status" "InterviewStatus" NOT NULL DEFAULT 'SCHEDULED',
    "icsSequence" INTEGER NOT NULL DEFAULT 0,
    "icsDownloadedSequence" INTEGER,
    "reminder24hSentAt" TIMESTAMP(3),
    "reminder1hSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Interview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewProposal" (
    "id" TEXT NOT NULL,
    "status" "InterviewProposalStatus" NOT NULL DEFAULT 'PENDING',
    "gmailMessageId" TEXT NOT NULL,
    "companyId" TEXT,
    "suggestedApplicationId" TEXT,
    "interviewId" TEXT,
    "startsAt" TIMESTAMP(3),
    "timeZone" TEXT,
    "durationMin" INTEGER,
    "type" "InterviewType",
    "meetingUrl" TEXT,
    "address" TEXT,
    "interviewerName" TEXT,
    "interviewerEmail" TEXT,
    "subject" TEXT,
    "evidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InterviewProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Interview_applicationId_idx" ON "Interview"("applicationId");

-- CreateIndex
CREATE INDEX "Interview_startsAt_idx" ON "Interview"("startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "InterviewProposal_gmailMessageId_key" ON "InterviewProposal"("gmailMessageId");

-- CreateIndex
CREATE INDEX "InterviewProposal_status_idx" ON "InterviewProposal"("status");

-- AddForeignKey
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewProposal" ADD CONSTRAINT "InterviewProposal_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE SET NULL ON UPDATE CASCADE;

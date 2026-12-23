-- CreateEnum
CREATE TYPE "ApplicationArtifactKind" AS ENUM ('CV_PDF', 'CV_ATS_PDF', 'COVER_LETTER_PDF', 'COVER_LETTER_TEXT', 'COMMON_ANSWERS');

-- CreateEnum
CREATE TYPE "SubmissionChannel" AS ENUM ('EMAIL', 'FORM');

-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('PREPARED', 'SENT', 'PRESENTED', 'PRESENTED_UNVERIFIED', 'CONFIRMED', 'FAILED');

-- DropIndex
DROP INDEX "Application_jobOpportunityId_idx";

-- AlterTable
ALTER TABLE "OutreachDraft" ADD COLUMN     "templateKey" TEXT,
ADD COLUMN     "templateVersion" INTEGER;

-- CreateTable
CREATE TABLE "ApplicationArtifact" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" "ApplicationArtifactKind" NOT NULL,
    "version" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT,
    "content" TEXT,
    "filename" TEXT,
    "provenance" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubmissionAttempt" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "channel" "SubmissionChannel" NOT NULL,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'PREPARED',
    "gmailMessageId" TEXT,
    "outreachDraftId" TEXT,
    "atsConfirmationMessageId" TEXT,
    "evidence" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubmissionAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApplicationArtifact_applicationId_idx" ON "ApplicationArtifact"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationArtifact_applicationId_kind_version_key" ON "ApplicationArtifact"("applicationId", "kind", "version");

-- CreateIndex
CREATE INDEX "SubmissionAttempt_applicationId_idx" ON "SubmissionAttempt"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "Application_jobOpportunityId_key" ON "Application"("jobOpportunityId");

-- AddForeignKey
ALTER TABLE "ApplicationArtifact" ADD CONSTRAINT "ApplicationArtifact_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionAttempt" ADD CONSTRAINT "SubmissionAttempt_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


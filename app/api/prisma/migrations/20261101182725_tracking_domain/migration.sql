-- CreateEnum
CREATE TYPE "ApplicationTargetType" AS ENUM ('JOB_OPPORTUNITY', 'COMPANY_TARGET');

-- CreateEnum
CREATE TYPE "ApplicationStage" AS ENUM ('PREPARING', 'SENT', 'IN_PROCESS', 'INTERVIEW', 'OFFER', 'REJECTED', 'NO_RESPONSE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'DONE', 'SKIPPED');

-- CreateTable
CREATE TABLE "Application" (
    "id" TEXT NOT NULL,
    "targetType" "ApplicationTargetType" NOT NULL,
    "jobOpportunityId" TEXT,
    "companyTargetId" TEXT,
    "stage" "ApplicationStage" NOT NULL DEFAULT 'PREPARING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUpAction" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowUpAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Application_jobOpportunityId_idx" ON "Application"("jobOpportunityId");

-- CreateIndex
CREATE INDEX "Application_companyTargetId_idx" ON "Application"("companyTargetId");

-- CreateIndex
CREATE INDEX "Application_stage_idx" ON "Application"("stage");

-- CreateIndex
CREATE INDEX "FollowUpAction_applicationId_idx" ON "FollowUpAction"("applicationId");

-- CreateIndex
CREATE INDEX "FollowUpAction_status_dueDate_idx" ON "FollowUpAction"("status", "dueDate");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_jobOpportunityId_fkey" FOREIGN KEY ("jobOpportunityId") REFERENCES "JobOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_companyTargetId_fkey" FOREIGN KEY ("companyTargetId") REFERENCES "CompanyTarget"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpAction" ADD CONSTRAINT "FollowUpAction_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

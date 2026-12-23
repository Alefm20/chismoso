-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('FACT', 'INFERENCE');

-- CreateEnum
CREATE TYPE "HiringSignalType" AS ENUM ('VACANCY_WEB', 'PUBLIC_ANNOUNCEMENT', 'GROWTH', 'NEW_PRODUCT', 'DESCRIBED_TECH_NEED', 'OTHER');

-- CreateEnum
CREATE TYPE "HiringSignalConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "AssessmentTargetType" AS ENUM ('JOB_OPPORTUNITY', 'COMPANY_TARGET');

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "retrievedAt" TIMESTAMP(3) NOT NULL,
    "excerpt" TEXT NOT NULL,
    "type" "EvidenceType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyHiringSignal" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" "HiringSignalType" NOT NULL,
    "url" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "excerpt" TEXT NOT NULL,
    "confidence" "HiringSignalConfidence" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyHiringSignal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoringConfig" (
    "id" TEXT NOT NULL,
    "version" SERIAL NOT NULL,
    "criteria" JSONB NOT NULL,
    "disqualifyingCriteria" JSONB,
    "threshold" INTEGER NOT NULL DEFAULT 0,
    "aiExplanationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoringConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpportunityAssessment" (
    "id" TEXT NOT NULL,
    "targetType" "AssessmentTargetType" NOT NULL,
    "jobOpportunityId" TEXT,
    "companyTargetId" TEXT,
    "scoringConfigId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "disqualified" BOOLEAN NOT NULL DEFAULT false,
    "breakdown" JSONB NOT NULL,
    "factIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "explanation" TEXT,
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpportunityAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Evidence_entityType_entityId_idx" ON "Evidence"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "CompanyHiringSignal_companyId_idx" ON "CompanyHiringSignal"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "ScoringConfig_version_key" ON "ScoringConfig"("version");

-- CreateIndex
CREATE INDEX "OpportunityAssessment_jobOpportunityId_idx" ON "OpportunityAssessment"("jobOpportunityId");

-- CreateIndex
CREATE INDEX "OpportunityAssessment_companyTargetId_idx" ON "OpportunityAssessment"("companyTargetId");

-- AddForeignKey
ALTER TABLE "CompanyHiringSignal" ADD CONSTRAINT "CompanyHiringSignal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityAssessment" ADD CONSTRAINT "OpportunityAssessment_jobOpportunityId_fkey" FOREIGN KEY ("jobOpportunityId") REFERENCES "JobOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityAssessment" ADD CONSTRAINT "OpportunityAssessment_companyTargetId_fkey" FOREIGN KEY ("companyTargetId") REFERENCES "CompanyTarget"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityAssessment" ADD CONSTRAINT "OpportunityAssessment_scoringConfigId_fkey" FOREIGN KEY ("scoringConfigId") REFERENCES "ScoringConfig"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateEnum
CREATE TYPE "SourcePath" AS ENUM ('PORTAL', 'GOOGLE_MAPS', 'WEB_PROSPECTING');

-- CreateEnum
CREATE TYPE "SourceAccess" AS ENUM ('API', 'FEED', 'RSS', 'CAREERS_PAGE', 'MANUAL');

-- CreateEnum
CREATE TYPE "OpportunityCertainty" AS ENUM ('VERIFIED_VACANCY', 'OUTDATED', 'INSUFFICIENT_INFO');

-- CreateEnum
CREATE TYPE "OpportunityLifecycle" AS ENUM ('DETECTED', 'NORMALIZED', 'VERIFIED_ACTIVE', 'OUTDATED', 'DUPLICATE');

-- CreateEnum
CREATE TYPE "CompanyTargetPath" AS ENUM ('GOOGLE_MAPS', 'WEB_PROSPECTING');

-- CreateEnum
CREATE TYPE "CompanyTargetCertainty" AS ENUM ('COMPANY_WITH_SIGNALS', 'RELEVANT_NOT_CONFIRMED', 'INSUFFICIENT_INFO');

-- CreateEnum
CREATE TYPE "ContactChannelType" AS ENUM ('EMAIL', 'FORM', 'OTHER');

-- CreateTable
CREATE TABLE "JobSource" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "path" "SourcePath" NOT NULL,
    "access" "SourceAccess" NOT NULL,
    "baseUrl" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "termsNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchDefinition" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "path" "SourcePath" NOT NULL,
    "terms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "zones" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "technologies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "filters" JSONB,
    "schedule" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchDefinitionSource" (
    "searchDefinitionId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,

    CONSTRAINT "SearchDefinitionSource_pkey" PRIMARY KEY ("searchDefinitionId","sourceId")
);

-- CreateTable
CREATE TABLE "DiscoveryRun" (
    "id" TEXT NOT NULL,
    "searchDefinitionId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "taskId" TEXT,
    "paramsSnapshot" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "newCount" INTEGER NOT NULL DEFAULT 0,
    "updatedCount" INTEGER NOT NULL DEFAULT 0,
    "duplicateCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB,

    CONSTRAINT "DiscoveryRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT,
    "mapsPlaceId" TEXT,
    "normalizedNameLocation" TEXT,
    "website" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobOpportunity" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "requirements" TEXT,
    "technologies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "modality" TEXT,
    "location" TEXT,
    "salaryMin" INTEGER,
    "salaryMax" INTEGER,
    "originalUrl" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastVerifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "certainty" "OpportunityCertainty" NOT NULL DEFAULT 'INSUFFICIENT_INFO',
    "lifecycle" "OpportunityLifecycle" NOT NULL DEFAULT 'DETECTED',
    "duplicateOfId" TEXT,

    CONSTRAINT "JobOpportunity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyTarget" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "path" "CompanyTargetPath" NOT NULL,
    "certainty" "CompanyTargetCertainty" NOT NULL DEFAULT 'INSUFFICIENT_INFO',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactChannel" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" "ContactChannelType" NOT NULL,
    "value" TEXT NOT NULL,
    "personName" TEXT,
    "role" TEXT,
    "sourceUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactChannel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JobSource_name_key" ON "JobSource"("name");

-- CreateIndex
CREATE INDEX "JobSource_enabled_idx" ON "JobSource"("enabled");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveryRun_taskId_key" ON "DiscoveryRun"("taskId");

-- CreateIndex
CREATE INDEX "DiscoveryRun_searchDefinitionId_idx" ON "DiscoveryRun"("searchDefinitionId");

-- CreateIndex
CREATE INDEX "DiscoveryRun_sourceId_idx" ON "DiscoveryRun"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "Company_domain_key" ON "Company"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "Company_mapsPlaceId_key" ON "Company"("mapsPlaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Company_normalizedNameLocation_key" ON "Company"("normalizedNameLocation");

-- CreateIndex
CREATE INDEX "JobOpportunity_lifecycle_idx" ON "JobOpportunity"("lifecycle");

-- CreateIndex
CREATE INDEX "JobOpportunity_certainty_idx" ON "JobOpportunity"("certainty");

-- CreateIndex
CREATE UNIQUE INDEX "JobOpportunity_companyId_originalUrl_key" ON "JobOpportunity"("companyId", "originalUrl");

-- CreateIndex
CREATE INDEX "CompanyTarget_companyId_idx" ON "CompanyTarget"("companyId");

-- CreateIndex
CREATE INDEX "CompanyTarget_certainty_idx" ON "CompanyTarget"("certainty");

-- CreateIndex
CREATE INDEX "ContactChannel_companyId_idx" ON "ContactChannel"("companyId");

-- AddForeignKey
ALTER TABLE "SearchDefinitionSource" ADD CONSTRAINT "SearchDefinitionSource_searchDefinitionId_fkey" FOREIGN KEY ("searchDefinitionId") REFERENCES "SearchDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchDefinitionSource" ADD CONSTRAINT "SearchDefinitionSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "JobSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveryRun" ADD CONSTRAINT "DiscoveryRun_searchDefinitionId_fkey" FOREIGN KEY ("searchDefinitionId") REFERENCES "SearchDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveryRun" ADD CONSTRAINT "DiscoveryRun_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "JobSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveryRun" ADD CONSTRAINT "DiscoveryRun_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BackgroundTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOpportunity" ADD CONSTRAINT "JobOpportunity_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOpportunity" ADD CONSTRAINT "JobOpportunity_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "JobSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOpportunity" ADD CONSTRAINT "JobOpportunity_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "JobOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyTarget" ADD CONSTRAINT "CompanyTarget_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactChannel" ADD CONSTRAINT "ContactChannel_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateEnum
CREATE TYPE "ProfessionalFactKind" AS ENUM ('EXPERIENCE', 'SKILL', 'TECHNOLOGY', 'PROJECT', 'ACHIEVEMENT', 'EDUCATION', 'LANGUAGE', 'LINK');

-- CreateEnum
CREATE TYPE "ProfessionalFactOrigin" AS ENUM ('ORIGINAL_CV', 'EXTRACTED_AI', 'CORRECTED_USER', 'INFERRED_AGENT');

-- CreateEnum
CREATE TYPE "ProfessionalFactStatus" AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'CORRECTED', 'REJECTED');

-- CreateTable
CREATE TABLE "CandidateProfile" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResumeDocument" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResumeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfessionalFact" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "kind" "ProfessionalFactKind" NOT NULL,
    "content" TEXT NOT NULL,
    "documentId" TEXT,
    "sourceQuote" TEXT,
    "origin" "ProfessionalFactOrigin" NOT NULL,
    "status" "ProfessionalFactStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfessionalFact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobPreference" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "confirmedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobPreference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResumeDocument_profileId_idx" ON "ResumeDocument"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "ResumeDocument_profileId_version_key" ON "ResumeDocument"("profileId", "version");

-- CreateIndex
CREATE INDEX "ProfessionalFact_profileId_status_idx" ON "ProfessionalFact"("profileId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "JobPreference_profileId_key" ON "JobPreference"("profileId");

-- AddForeignKey
ALTER TABLE "ResumeDocument" ADD CONSTRAINT "ResumeDocument_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfessionalFact" ADD CONSTRAINT "ProfessionalFact_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfessionalFact" ADD CONSTRAINT "ProfessionalFact_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ResumeDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPreference" ADD CONSTRAINT "JobPreference_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

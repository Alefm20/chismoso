-- CreateEnum
CREATE TYPE "CompanyType" AS ENUM ('STARTUP', 'AGENCY', 'SMB', 'ENTERPRISE', 'PUBLIC', 'NONPROFIT', 'OTHER');

-- CreateEnum
CREATE TYPE "CompanyRelationship" AS ENUM ('EMPLOYER', 'CLIENT', 'BOTH');

-- CreateEnum
CREATE TYPE "CompanyTargetStatus" AS ENUM ('NEW', 'RESEARCHED', 'CONTACTED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "CompanyDiscoveredBy" AS ENUM ('OSM', 'SCRAPER', 'ASSISTANT', 'MANUAL', 'GOOGLE_MAPS');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CompanyTargetPath" ADD VALUE 'OSM';
ALTER TYPE "CompanyTargetPath" ADD VALUE 'ASSISTANT';
ALTER TYPE "CompanyTargetPath" ADD VALUE 'MANUAL';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "address" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "industry" TEXT,
ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "linkedinUrl" TEXT,
ADD COLUMN     "lng" DOUBLE PRECISION,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "size" TEXT,
ADD COLUMN     "technologies" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "type" "CompanyType";

-- AlterTable
ALTER TABLE "CompanyTarget" ADD COLUMN     "discoveredBy" "CompanyDiscoveredBy" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "fitScore" DOUBLE PRECISION,
ADD COLUMN     "relationship" "CompanyRelationship" NOT NULL DEFAULT 'EMPLOYER',
ADD COLUMN     "searchDefinitionId" TEXT,
ADD COLUMN     "status" "CompanyTargetStatus" NOT NULL DEFAULT 'NEW';

-- CreateIndex
CREATE INDEX "CompanyTarget_relationship_idx" ON "CompanyTarget"("relationship");

-- CreateIndex
CREATE INDEX "CompanyTarget_status_idx" ON "CompanyTarget"("status");

-- AddForeignKey
ALTER TABLE "CompanyTarget" ADD CONSTRAINT "CompanyTarget_searchDefinitionId_fkey" FOREIGN KEY ("searchDefinitionId") REFERENCES "SearchDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

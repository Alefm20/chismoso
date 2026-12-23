-- CreateEnum
CREATE TYPE "EnrichmentMode" AS ENUM ('SCRAPER', 'AGENT');

-- AlterTable
ALTER TABLE "CompanyEnrichment" ADD COLUMN     "mode" "EnrichmentMode" NOT NULL DEFAULT 'SCRAPER',
ADD COLUMN     "tokensUsed" INTEGER;

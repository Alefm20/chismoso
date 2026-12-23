-- AlterTable
ALTER TABLE "JobOpportunity" ADD COLUMN     "contentHash" TEXT;

-- CreateIndex
CREATE INDEX "JobOpportunity_contentHash_idx" ON "JobOpportunity"("contentHash");

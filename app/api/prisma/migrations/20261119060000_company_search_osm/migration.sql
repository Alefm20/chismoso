-- AlterEnum
ALTER TYPE "SourcePath" ADD VALUE 'OSM';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "osmId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Company_osmId_key" ON "Company"("osmId");

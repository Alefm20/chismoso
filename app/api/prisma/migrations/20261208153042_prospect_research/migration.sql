-- CreateEnum
CREATE TYPE "ProspectConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "ProspectNeedKind" AS ENUM ('DEMONSTRATED', 'INFERRED');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "district" TEXT,
ADD COLUMN     "metroArea" TEXT;

-- AlterTable
ALTER TABLE "CompanyTarget" ADD COLUMN     "confidence" "ProspectConfidence",
ADD COLUMN     "fitRationale" TEXT,
ADD COLUMN     "need" TEXT,
ADD COLUMN     "needKind" "ProspectNeedKind",
ADD COLUMN     "offer" TEXT,
ADD COLUMN     "researchedAt" TIMESTAMP(3),
ADD COLUMN     "scoreBreakdown" JSONB;

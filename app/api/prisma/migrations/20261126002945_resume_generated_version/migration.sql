-- CreateEnum
CREATE TYPE "ResumeSource" AS ENUM ('UPLOADED', 'GENERATED');

-- AlterTable
ALTER TABLE "ResumeDocument" ADD COLUMN     "basedOnId" TEXT,
ADD COLUMN     "content" JSONB,
ADD COLUMN     "source" "ResumeSource" NOT NULL DEFAULT 'UPLOADED';

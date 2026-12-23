-- AlterTable
ALTER TABLE "ResumeDocument" ADD COLUMN     "differences" JSONB,
ADD COLUMN     "plan" JSONB,
ADD COLUMN     "template" TEXT;

-- AlterTable
ALTER TABLE "AssistantSession" ADD COLUMN     "model" TEXT,
ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'all';

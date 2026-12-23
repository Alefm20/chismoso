-- AlterTable
ALTER TABLE "AgentPlanStep" ADD COLUMN     "currentAction" TEXT,
ADD COLUMN     "currentActionAt" TIMESTAMP(3);

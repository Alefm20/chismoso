-- CreateEnum
CREATE TYPE "AgentPlanStatus" AS ENUM ('PROPOSED', 'APPROVED', 'RUNNING', 'DONE', 'REJECTED', 'FAILED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AgentPlanOrigin" AS ENUM ('CHAT', 'USER_REQUEST', 'AGENT');

-- CreateEnum
CREATE TYPE "AgentPlanStepStatus" AS ENUM ('PENDING', 'QUEUED', 'RUNNING', 'DONE', 'DONE_WITH_CONCERNS', 'NEEDS_CONTEXT', 'BLOCKED', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateTable
CREATE TABLE "AgentPlan" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "skill" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "sessionId" TEXT,
    "origin" "AgentPlanOrigin" NOT NULL,
    "questions" JSONB NOT NULL,
    "contemplates" TEXT[],
    "limits" JSONB NOT NULL,
    "budget" JSONB NOT NULL,
    "claudeCalls" INTEGER NOT NULL DEFAULT 0,
    "tokensUsed" INTEGER NOT NULL DEFAULT 0,
    "hash" TEXT NOT NULL,
    "status" "AgentPlanStatus" NOT NULL DEFAULT 'PROPOSED',
    "summary" TEXT,
    "error" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentPlanStep" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "wave" INTEGER NOT NULL,
    "subagentType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "tools" TEXT[],
    "skills" TEXT[],
    "dependsOn" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "status" "AgentPlanStepStatus" NOT NULL DEFAULT 'PENDING',
    "report" JSONB,
    "claudeCalls" INTEGER NOT NULL DEFAULT 0,
    "tokensUsed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "agentRunStepId" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AgentPlanStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentPlan_status_createdAt_idx" ON "AgentPlan"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AgentPlan_sessionId_idx" ON "AgentPlan"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentPlanStep_agentRunStepId_key" ON "AgentPlanStep"("agentRunStepId");

-- CreateIndex
CREATE INDEX "AgentPlanStep_status_idx" ON "AgentPlanStep"("status");

-- CreateIndex
CREATE UNIQUE INDEX "AgentPlanStep_planId_order_key" ON "AgentPlanStep"("planId", "order");

-- AddForeignKey
ALTER TABLE "AgentPlanStep" ADD CONSTRAINT "AgentPlanStep_planId_fkey" FOREIGN KEY ("planId") REFERENCES "AgentPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentPlanStep" ADD CONSTRAINT "AgentPlanStep_agentRunStepId_fkey" FOREIGN KEY ("agentRunStepId") REFERENCES "AgentRunStep"("id") ON DELETE SET NULL ON UPDATE CASCADE;

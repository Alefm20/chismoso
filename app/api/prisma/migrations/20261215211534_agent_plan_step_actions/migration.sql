-- CreateTable
CREATE TABLE "AgentPlanStepAction" (
    "id" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "toolUseId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "input" TEXT,
    "result" TEXT,
    "ok" BOOLEAN,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AgentPlanStepAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentPlanStepAction_stepId_startedAt_idx" ON "AgentPlanStepAction"("stepId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentPlanStepAction_stepId_toolUseId_key" ON "AgentPlanStepAction"("stepId", "toolUseId");

-- AddForeignKey
ALTER TABLE "AgentPlanStepAction" ADD CONSTRAINT "AgentPlanStepAction_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "AgentPlanStep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

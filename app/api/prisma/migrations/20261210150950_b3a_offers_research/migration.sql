-- AlterTable
ALTER TABLE "ResumeDocument" ADD COLUMN     "opportunityId" TEXT;

-- CreateTable
CREATE TABLE "OpportunityResearch" (
    "id" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "status" "BackgroundTaskStatus" NOT NULL DEFAULT 'QUEUED',
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OpportunityResearch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OpportunityResearch_taskId_key" ON "OpportunityResearch"("taskId");

-- CreateIndex
CREATE INDEX "OpportunityResearch_opportunityId_idx" ON "OpportunityResearch"("opportunityId");

-- CreateIndex
CREATE INDEX "OpportunityResearch_status_idx" ON "OpportunityResearch"("status");

-- CreateIndex
CREATE INDEX "ResumeDocument_opportunityId_idx" ON "ResumeDocument"("opportunityId");

-- AddForeignKey
ALTER TABLE "ResumeDocument" ADD CONSTRAINT "ResumeDocument_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "JobOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityResearch" ADD CONSTRAINT "OpportunityResearch_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "JobOpportunity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityResearch" ADD CONSTRAINT "OpportunityResearch_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BackgroundTask"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Fuente «Añadida a mano» (B3a, DEC-105): ofertas pegadas o adjuntas en el
-- chat. Origen manual, sin conector ni programación; sin purposes para que
-- el Centro de búsqueda no la ofrezca como fuente de búsqueda. Idempotente.
INSERT INTO "JobSource" ("id", "name", "path", "access", "enabled", "termsNotes", "allowedTriggers", "executor", "purposes")
VALUES (
  gen_random_uuid()::text,
  'Añadida a mano',
  'PORTAL',
  'MANUAL',
  true,
  'Ofertas que la persona pega o adjunta en el asistente. No se consulta ningún sitio.',
  ARRAY['MANUAL', 'AGENT']::"TriggerKind"[],
  'AGENT',
  ARRAY[]::"SourcePurpose"[]
)
ON CONFLICT ("name") DO NOTHING;

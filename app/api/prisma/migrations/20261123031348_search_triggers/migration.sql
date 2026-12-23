-- CreateEnum
CREATE TYPE "TriggerKind" AS ENUM ('MANUAL', 'AGENT', 'SCHEDULED');

-- CreateEnum
CREATE TYPE "SourceExecutor" AS ENUM ('WORKER', 'AGENT');

-- CreateEnum
CREATE TYPE "SearchFrequency" AS ENUM ('DAILY', 'EVERY_12H', 'WEEKLY');

-- CreateEnum
CREATE TYPE "DiscoveryRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'NO_CONNECTOR');

-- AlterTable
ALTER TABLE "DiscoveryRun" ADD COLUMN     "status" "DiscoveryRunStatus" NOT NULL DEFAULT 'RUNNING',
ADD COLUMN     "trigger" "TriggerKind" NOT NULL DEFAULT 'MANUAL';

-- AlterTable
ALTER TABLE "JobSource" ADD COLUMN     "allowedTriggers" "TriggerKind"[] DEFAULT ARRAY['MANUAL', 'AGENT']::"TriggerKind"[],
ADD COLUMN     "executor" "SourceExecutor" NOT NULL DEFAULT 'WORKER';

-- AlterTable
ALTER TABLE "SearchDefinition" ADD COLUMN     "frequency" "SearchFrequency",
ADD COLUMN     "lastRunAt" TIMESTAMP(3),
ADD COLUMN     "nextRunAt" TIMESTAMP(3),
ADD COLUMN     "triggers" "TriggerKind"[] DEFAULT ARRAY['MANUAL', 'AGENT']::"TriggerKind"[];

-- CreateIndex
CREATE INDEX "DiscoveryRun_status_idx" ON "DiscoveryRun"("status");

-- CreateIndex
CREATE INDEX "SearchDefinition_active_nextRunAt_idx" ON "SearchDefinition"("active", "nextRunAt");

-- Backfill (aditivo, sin borrar nada).
-- Runs ya cerrados: su estado se deduce de finishedAt / errorCount.
UPDATE "DiscoveryRun" SET "status" = CASE WHEN "errorCount" > 0 THEN 'FAILED'::"DiscoveryRunStatus" ELSE 'COMPLETED'::"DiscoveryRunStatus" END
WHERE "finishedAt" IS NOT NULL;

-- Portales con API/FEED/RSS admiten también la programación; OSM, Google
-- Maps y prospección web se quedan en MANUAL + AGENT (términos de uso, CON-009).
UPDATE "JobSource" SET "allowedTriggers" = ARRAY['MANUAL', 'AGENT', 'SCHEDULED']::"TriggerKind"[]
WHERE "path" = 'PORTAL' AND "access" IN ('API', 'FEED', 'RSS');

-- Última ejecución conocida de cada búsqueda.
UPDATE "SearchDefinition" d SET "lastRunAt" = r.last
FROM (SELECT "searchDefinitionId", MAX("startedAt") AS last FROM "DiscoveryRun" GROUP BY "searchDefinitionId") r
WHERE r."searchDefinitionId" = d."id";

-- CreateEnum
CREATE TYPE "KnowledgeLayer" AS ENUM ('SEMANTIC', 'EPISODIC', 'STRATEGIC');

-- CreateEnum
CREATE TYPE "KnowledgeStatus" AS ENUM ('CONFIRMED', 'INFERRED', 'PENDING', 'REJECTED', 'OBSOLETE');

-- CreateEnum
CREATE TYPE "KnowledgeOrigin" AS ENUM ('USER', 'DOCUMENT', 'ACTIVITY', 'AGENT', 'SYSTEM');

-- CreateTable
CREATE TABLE "KnowledgeNode" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "value" JSONB NOT NULL DEFAULT '{}',
    "layer" "KnowledgeLayer" NOT NULL,
    "status" "KnowledgeStatus" NOT NULL,
    "origin" "KnowledgeOrigin" NOT NULL,
    "confidence" DOUBLE PRECISION,
    "refEntityType" TEXT,
    "refEntityId" TEXT,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validTo" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeEdge" (
    "id" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "relation" TEXT NOT NULL,
    "status" "KnowledgeStatus" NOT NULL,
    "origin" "KnowledgeOrigin" NOT NULL,
    "evidenceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeEdge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "KnowledgeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnowledgeNode_status_idx" ON "KnowledgeNode"("status");

-- CreateIndex
CREATE INDEX "KnowledgeNode_layer_idx" ON "KnowledgeNode"("layer");

-- CreateIndex
CREATE INDEX "KnowledgeNode_refEntityType_refEntityId_idx" ON "KnowledgeNode"("refEntityType", "refEntityId");

-- CreateIndex
CREATE INDEX "KnowledgeNode_updatedAt_idx" ON "KnowledgeNode"("updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeNode_type_key_key" ON "KnowledgeNode"("type", "key");

-- CreateIndex
CREATE INDEX "KnowledgeEdge_toId_idx" ON "KnowledgeEdge"("toId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeEdge_fromId_relation_toId_key" ON "KnowledgeEdge"("fromId", "relation", "toId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeEvent_idempotencyKey_key" ON "KnowledgeEvent"("idempotencyKey");

-- CreateIndex
CREATE INDEX "KnowledgeEvent_processedAt_occurredAt_idx" ON "KnowledgeEvent"("processedAt", "occurredAt");

-- AddForeignKey
ALTER TABLE "KnowledgeEdge" ADD CONSTRAINT "KnowledgeEdge_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "KnowledgeNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeEdge" ADD CONSTRAINT "KnowledgeEdge_toId_fkey" FOREIGN KEY ("toId") REFERENCES "KnowledgeNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

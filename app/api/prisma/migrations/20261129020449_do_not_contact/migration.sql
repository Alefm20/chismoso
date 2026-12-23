-- CreateEnum
CREATE TYPE "DoNotContactKind" AS ENUM ('EMAIL', 'DOMAIN');

-- CreateEnum
CREATE TYPE "DoNotContactReason" AS ENUM ('MANUAL', 'UNSUBSCRIBE', 'HARD_BOUNCE', 'GDPR_REQUEST');

-- CreateTable
CREATE TABLE "DoNotContact" (
    "id" TEXT NOT NULL,
    "kind" "DoNotContactKind" NOT NULL,
    "valueHash" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "reason" "DoNotContactReason" NOT NULL,
    "note" TEXT,
    "createdBy" "AuditActorType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoNotContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DoNotContact_kind_valueHash_key" ON "DoNotContact"("kind", "valueHash");

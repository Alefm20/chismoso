-- CreateEnum
CREATE TYPE "MailDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateEnum
CREATE TYPE "MailSentVia" AS ENUM ('BACKEND', 'MCP', 'MANUAL_GMAIL');

-- CreateTable
CREATE TABLE "MailContact" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "contactChannelId" TEXT,
    "companyId" TEXT,
    "lastMessageAt" TIMESTAMP(3),
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailMessage" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "direction" "MailDirection" NOT NULL,
    "sentVia" "MailSentVia",
    "draftId" TEXT,
    "gmailMessageId" TEXT NOT NULL,
    "gmailThreadId" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "toAddresses" TEXT[],
    "subject" TEXT NOT NULL,
    "snippet" TEXT NOT NULL,
    "bodyText" TEXT NOT NULL,
    "bodyHtml" TEXT,
    "attachmentNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sentAt" TIMESTAMP(3) NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MailContact_email_key" ON "MailContact"("email");

-- CreateIndex
CREATE UNIQUE INDEX "MailContact_contactChannelId_key" ON "MailContact"("contactChannelId");

-- CreateIndex
CREATE INDEX "MailContact_lastMessageAt_idx" ON "MailContact"("lastMessageAt");

-- CreateIndex
CREATE INDEX "MailContact_companyId_idx" ON "MailContact"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "MailMessage_draftId_key" ON "MailMessage"("draftId");

-- CreateIndex
CREATE UNIQUE INDEX "MailMessage_gmailMessageId_key" ON "MailMessage"("gmailMessageId");

-- CreateIndex
CREATE INDEX "MailMessage_contactId_sentAt_idx" ON "MailMessage"("contactId", "sentAt");

-- CreateIndex
CREATE INDEX "MailMessage_gmailThreadId_idx" ON "MailMessage"("gmailThreadId");

-- AddForeignKey
ALTER TABLE "MailContact" ADD CONSTRAINT "MailContact_contactChannelId_fkey" FOREIGN KEY ("contactChannelId") REFERENCES "ContactChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailContact" ADD CONSTRAINT "MailContact_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailMessage" ADD CONSTRAINT "MailMessage_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "MailContact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailMessage" ADD CONSTRAINT "MailMessage_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "OutreachDraft"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill (DEC-048): una MailContact por cada dirección ContactChannel EMAIL
-- existente, normalizada (trim + minúsculas). Si la misma dirección aparece en
-- varios canales, se enlaza el más antiguo. Idempotente (ON CONFLICT).
INSERT INTO "MailContact" ("id", "email", "contactChannelId", "companyId", "unreadCount", "createdAt", "updatedAt")
SELECT DISTINCT ON (lower(trim(cc."value")))
    gen_random_uuid()::text, lower(trim(cc."value")), cc."id", cc."companyId", 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ContactChannel" cc
WHERE cc."type" = 'EMAIL' AND position('@' in cc."value") > 0
ORDER BY lower(trim(cc."value")), cc."createdAt", cc."id"
ON CONFLICT DO NOTHING;

-- Rollback (manual; solo añade tablas y enums nuevos, el backfill se deriva de ContactChannel):
--   DROP TABLE "MailMessage";
--   DROP TABLE "MailContact";
--   DROP TYPE "MailSentVia";
--   DROP TYPE "MailDirection";

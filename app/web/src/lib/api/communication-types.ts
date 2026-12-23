// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

import type { Company } from "./company-types"
import type { CommunicationEvent, CommunicationEventType } from "./application-types"

export type { CommunicationEvent, CommunicationEventType }

export type OutreachTargetType = "JOB_OPPORTUNITY" | "COMPANY_TARGET"
export type DraftStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "SUPERSEDED"
export type ApprovalChannel = "DASHBOARD" | "CLI"

export interface RecipientChannel {
  id: string
  companyId: string
  type: "EMAIL" | "FORM" | "OTHER"
  value: string
  personName: string | null
  role: string | null
}

export interface OutreachApproval {
  id: string
  draftId: string
  approvedHash: string
  approvedRecipient: string
  channel: ApprovalChannel
  usedAt: string | null
  expiresAt: string
  createdAt: string
}

export interface OutreachDraft {
  id: string
  targetType: OutreachTargetType
  jobOpportunityId: string | null
  jobOpportunity: { id: string; title: string; company: Company } | null
  companyTargetId: string | null
  companyTarget: { id: string; company: Company } | null
  recipientChannelId: string
  recipientChannel: RecipientChannel
  subject: string
  body: string
  attachments: string[]
  citedFactIds: string[]
  citedEvidenceIds: string[]
  contentHash: string
  // B2: plantilla del correo HTML (null = texto plano).
  templateKey?: string | null
  templateVersion?: number | null
  version: number
  status: DraftStatus
  previousVersionId: string | null
  approvals: OutreachApproval[]
  createdAt: string
  updatedAt: string
}

export function findValidApproval(draft: OutreachDraft): OutreachApproval | undefined {
  const now = Date.now()
  return draft.approvals.find(
    (a) => a.usedAt === null && new Date(a.expiresAt).getTime() > now,
  )
}

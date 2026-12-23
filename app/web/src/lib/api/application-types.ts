// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

import type { Company } from "./company-types"

export type ApplicationTargetType = "JOB_OPPORTUNITY" | "COMPANY_TARGET"

export type ApplicationStage =
  | "PREPARING"
  | "SENT"
  | "IN_PROCESS"
  | "INTERVIEW"
  | "OFFER"
  | "REJECTED"
  | "NO_RESPONSE"
  | "WITHDRAWN"

export interface Application {
  id: string
  targetType: ApplicationTargetType
  jobOpportunityId: string | null
  jobOpportunity: { id: string; title: string; company: Company; originalUrl?: string } | null
  companyTargetId: string | null
  companyTarget: { id: string; company: Company } | null
  stage: ApplicationStage
  createdAt: string
  updatedAt: string
}

export type CommunicationEventType =
  | "SEND_ATTEMPT"
  | "SENT"
  | "DELIVERED"
  | "BOUNCED"
  | "REPLY_RECEIVED"
  | "ERROR"

export interface CommunicationEvent {
  id: string
  draftId: string
  approvalId: string | null
  type: CommunicationEventType
  providerMessageId: string | null
  detail: Record<string, unknown> | null
  occurredAt: string
}

export type FollowUpStatus = "PENDING" | "DONE" | "SKIPPED"

export interface FollowUpAction {
  id: string
  applicationId: string
  dueDate: string
  note: string | null
  status: FollowUpStatus
  createdAt: string
}

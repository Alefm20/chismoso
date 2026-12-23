// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

export type OpportunityCertainty = "VERIFIED_VACANCY" | "OUTDATED" | "INSUFFICIENT_INFO"

export type OpportunityLifecycle =
  | "DETECTED"
  | "NORMALIZED"
  | "VERIFIED_ACTIVE"
  | "OUTDATED"
  | "DUPLICATE"

export interface Company {
  id: string
  name: string
  domain: string | null
  mapsPlaceId: string | null
  normalizedNameLocation: string | null
  website: string | null
  createdAt: string
  updatedAt: string
}

export type SourcePath = "PORTAL" | "GOOGLE_MAPS" | "WEB_PROSPECTING"
export type SourceAccess = "API" | "FEED" | "RSS" | "CAREERS_PAGE" | "MANUAL"

export interface JobSource {
  id: string
  name: string
  path: SourcePath
  access: SourceAccess
  baseUrl: string | null
  enabled: boolean
  termsNotes: string | null
  createdAt: string
}

export interface JobOpportunity {
  id: string
  companyId: string
  company: Company
  sourceId: string
  source: JobSource
  title: string
  description: string | null
  requirements: string | null
  technologies: string[]
  modality: string | null
  location: string | null
  salaryMin: number | null
  salaryMax: number | null
  salaryCurrency: string | null
  contractType: string | null
  originalUrl: string
  publishedAt: string | null
  detectedAt: string
  lastVerifiedAt: string
  certainty: OpportunityCertainty
  lifecycle: OpportunityLifecycle
  duplicateOfId: string | null
}

export type AssessmentTargetType = "JOB_OPPORTUNITY" | "COMPANY_TARGET"

export interface AssessmentBreakdownItem {
  key: string
  label: string
  weight: number
  score: number
}

export interface OpportunityAssessment {
  id: string
  targetType: AssessmentTargetType
  jobOpportunityId: string | null
  companyTargetId: string | null
  scoringConfigId: string
  score: number
  disqualified: boolean
  breakdown: AssessmentBreakdownItem[]
  factIds: string[]
  explanation: string | null
  stale: boolean
  createdAt: string
}

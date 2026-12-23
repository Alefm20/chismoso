import type { operations } from "./schema"

// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

export interface ResumeDocument {
  id: string
  profileId: string
  version: number
  filePath: string
  fileHash: string
  format: string
  sizeBytes: number
  createdAt: string
  source?: "UPLOADED" | "GENERATED"
  content?: { plan?: { approach?: string } } | null
}

export type FactKind =
  | "EXPERIENCE"
  | "SKILL"
  | "TECHNOLOGY"
  | "PROJECT"
  | "ACHIEVEMENT"
  | "EDUCATION"
  | "LANGUAGE"
  | "LINK"

export type FactOrigin = "ORIGINAL_CV" | "EXTRACTED_AI" | "CORRECTED_USER" | "INFERRED_AGENT"
export type FactStatus = "PENDING_REVIEW" | "CONFIRMED" | "CORRECTED" | "REJECTED"

export interface ProfessionalFact {
  id: string
  profileId: string
  kind: FactKind
  content: string
  documentId: string | null
  sourceQuote: string | null
  origin: FactOrigin
  status: FactStatus
  createdAt: string
  updatedAt: string
}

export interface JobPreferenceData {
  positions: string[]
  seniority?: string
  technologies: string[]
  modality?: "REMOTE" | "HYBRID" | "ONSITE"
  locations: string[]
  salaryMin?: number
  salaryMax?: number
  contractType?: string
  phone?: string
  email?: string
}

export interface JobPreference {
  id: string
  profileId: string
  data: JobPreferenceData
  confirmedFields: string[]
  updatedAt: string
}

export type TechCategory =
  | "FRONTEND"
  | "BACKEND"
  | "DATABASE"
  | "DEVOPS"
  | "CLOUD"
  | "MOBILE"
  | "TESTING"
  | "OTHER"

export interface Technology {
  id: string
  category: TechCategory
  name: string
  createdAt: string
}

export interface CandidateSkill {
  id: string
  profileId: string
  technologyId: string
  technology: Technology
  createdAt: string
}

export interface VersionChange {
  section: string
  text: string
}

// Revisión de una propuesta de versión del CV.
export interface ResumeVersionReviewData {
  template: string
  pages: number
  plan: {
    template: string
    approach: string
    reason: string
    prioritized: string[]
    keywords: string[]
    unsupported: string[]
  }
  differences: {
    removed: VersionChange[]
    moved: VersionChange[]
    rewritten: { section: string; before: string; after: string }[]
  }
  warnings: string[]
  /** Frente a tu CV subido: lo que no se usa y lo que no sale de él. */
  coverage: { missing: string[]; added: string[] }
}

// Datos personales (REQ-044): identidad y enlaces que firman los correos.
export type PersonalProfile =
  operations["PersonalController_get"]["responses"][200]["content"]["application/json"]
export type PersonalPrefill =
  operations["PersonalController_prefill"]["responses"][200]["content"]["application/json"]
export type SignaturePreview =
  operations["PersonalController_preview"]["responses"][200]["content"]["application/json"]
export const PERSONAL_FIELDS = [
  "fullName", "headline", "email", "phone", "location",
  "portfolioUrl", "linkedinUrl", "githubUrl", "websiteUrl", "bookingUrl",
] as const
export type PersonalField = (typeof PERSONAL_FIELDS)[number]
// El esquema OpenAPI tipa las URLs como `unknown` (safeHttpUrl); la web
// siempre envía los 10 campos como texto o null.
export type PersonalProfileInput = Record<PersonalField, string | null>

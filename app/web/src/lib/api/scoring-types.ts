// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

export interface Criterion {
  key: string
  label: string
  weight: number
}

export interface DisqualifyingCriterion {
  key: string
  label: string
}

export interface ScoringConfig {
  id: string
  version: number
  criteria: Criterion[]
  disqualifyingCriteria: DisqualifyingCriterion[] | null
  threshold: number
  aiExplanationEnabled: boolean
  active: boolean
  createdAt: string
}

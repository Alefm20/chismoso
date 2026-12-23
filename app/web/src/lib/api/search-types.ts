// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

export type SourcePath = "PORTAL" | "GOOGLE_MAPS" | "WEB_PROSPECTING" | "OSM" | "OVERTURE"
export type SourceAccess = "API" | "FEED" | "RSS" | "CAREERS_PAGE" | "MANUAL"

// Quién lanza una búsqueda: la persona (dashboard), el agente (MCP) o la
// programación del worker. Cada fuente declara cuáles admite.
export type TriggerKind = "MANUAL" | "AGENT" | "SCHEDULED"
export type SourceExecutor = "WORKER" | "AGENT"
// Para qué sirve una fuente / qué busca una búsqueda.
export type SourcePurpose = "JOBS" | "CLIENTS" | "EMPLOYERS"
export type SearchFrequency = "DAILY" | "EVERY_12H" | "WEEKLY"
export type DiscoveryRunStatus = "RUNNING" | "COMPLETED" | "FAILED" | "NO_CONNECTOR"
// Si la fuente se puede usar ya y, si no, por qué (GET /sources).
export type SourceHealth = "READY" | "MISSING_KEY" | "NO_CONNECTOR" | "UNAVAILABLE" | "AGENT"

export interface JobSource {
  id: string
  name: string
  path: SourcePath
  access: SourceAccess
  baseUrl: string | null
  enabled: boolean
  termsNotes: string | null
  allowedTriggers: TriggerKind[]
  executor: SourceExecutor
  createdAt: string
  health: SourceHealth
  lastCheckedAt: string | null
  lastError: string | null
  purposes: SourcePurpose[]
}

export interface SourceTestResult {
  ok: boolean
  health: SourceHealth
  results: number
  error: string | null
}

export interface SearchDefinitionSource {
  searchDefinitionId: string
  sourceId: string
  source: JobSource
}

export interface DiscoveryRun {
  id: string
  searchDefinitionId: string
  sourceId: string
  source?: { id: string; name: string; path: SourcePath; executor: SourceExecutor }
  taskId: string | null
  paramsSnapshot: Record<string, unknown> | null
  startedAt: string
  finishedAt: string | null
  newCount: number
  updatedCount: number
  duplicateCount: number
  errorCount: number
  errors: Record<string, unknown> | null
  trigger: TriggerKind
  status: DiscoveryRunStatus
}

export interface SearchDefinition {
  id: string
  name: string
  path: SourcePath
  terms: string[]
  zones: string[]
  technologies: string[]
  filters: Record<string, unknown> | null
  schedule: string | null
  active: boolean
  triggers: TriggerKind[]
  purpose: SourcePurpose | null
  frequency: SearchFrequency | null
  nextRunAt: string | null
  lastRunAt: string | null
  lastRun: DiscoveryRun | null
  sources: SearchDefinitionSource[]
  createdAt: string
  updatedAt: string
}

// Un lanzamiento de búsqueda (todas sus fuentes) para la bandeja de
// actividad: GET /runs/activity. Fechas como string (JSON).
export interface SearchLaunch {
  key: string
  searchDefinitionId: string
  name: string
  trigger: TriggerKind
  startedAt: string
  finishedAt: string | null
  status: "RUNNING" | "COMPLETED" | "FAILED"
  total: number
  finished: number
  failed: number
  noConnector: number
  newCount: number
  currentSource: string | null
  errors: { source: string; message: string }[]
}

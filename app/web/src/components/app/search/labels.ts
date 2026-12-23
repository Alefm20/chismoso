import type {
  DiscoveryRunStatus,
  SourceHealth,
  SourcePurpose,
  SearchFrequency,
  SourceAccess,
  SourcePath,
  TriggerKind,
} from "@/lib/api/search-types"

export const pathLabel: Record<SourcePath, string> = {
  PORTAL: "Portal de empleo",
  OSM: "Mapas (OpenStreetMap)",
  OVERTURE: "Mapas (Overture)",
  GOOGLE_MAPS: "Google Maps",
  WEB_PROSPECTING: "Web",
}

export const accessLabel: Record<SourceAccess, string> = {
  API: "API",
  FEED: "Feed",
  RSS: "RSS",
  CAREERS_PAGE: "Página de empleo",
  MANUAL: "Manual",
}

export const triggerLabel: Record<TriggerKind, string> = {
  MANUAL: "Manual",
  AGENT: "Agente",
  SCHEDULED: "Programado",
}

export const triggerHelp: Record<TriggerKind, string> = {
  MANUAL: "La lanzas tú desde el dashboard",
  AGENT: "La puede lanzar el agente (Claude) por MCP",
  SCHEDULED: "Se lanza sola con la frecuencia elegida",
}

export const frequencyLabel: Record<SearchFrequency, string> = {
  DAILY: "Diario",
  EVERY_12H: "Cada 12 h",
  WEEKLY: "Semanal",
}

export const runStatusLabel: Record<DiscoveryRunStatus, string> = {
  RUNNING: "En curso",
  COMPLETED: "Terminada",
  FAILED: "Con errores",
  NO_CONNECTOR: "Sin conector",
}

export const runStatusVariant: Record<
  DiscoveryRunStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  RUNNING: "secondary",
  COMPLETED: "outline",
  FAILED: "destructive",
  NO_CONNECTOR: "outline",
}

export const TRIGGER_ORDER: TriggerKind[] = ["MANUAL", "AGENT", "SCHEDULED"]

export function formatDateTime(value: string) {
  return new Date(value).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })
}

// Activadores que admiten TODAS las fuentes elegidas (una búsqueda solo
// puede usar los que todas permiten; si no, la API responde 409).
export function commonTriggers(sources: { allowedTriggers: TriggerKind[] }[]): TriggerKind[] {
  if (sources.length === 0) return []
  return TRIGGER_ORDER.filter((t) => sources.every((s) => s.allowedTriggers.includes(t)))
}

export function parseList(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
}

export const healthLabel: Record<SourceHealth, string> = {
  READY: "Lista",
  MISSING_KEY: "Falta clave",
  NO_CONNECTOR: "Sin conector",
  UNAVAILABLE: "No disponible",
  AGENT: "Agente",
}

export const healthVariant: Record<SourceHealth, "default" | "secondary" | "destructive" | "outline"> = {
  READY: "default",
  MISSING_KEY: "destructive",
  NO_CONNECTOR: "outline",
  UNAVAILABLE: "destructive",
  AGENT: "secondary",
}

export const PURPOSE_ORDER: SourcePurpose[] = ["JOBS", "CLIENTS", "EMPLOYERS"]

export const purposeLabel: Record<SourcePurpose, string> = {
  JOBS: "Trabajo",
  CLIENTS: "Clientes",
  EMPLOYERS: "Empleadores",
}

export const purposeHelp: Record<SourcePurpose, string> = {
  JOBS: "Ofertas de empleo en portales",
  CLIENTS: "Negocios a los que vender apps, webs o automatizaciones",
  EMPLOYERS: "Empresas donde podrías trabajar",
}

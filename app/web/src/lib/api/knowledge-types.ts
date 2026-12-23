// La API no documenta los esquemas de respuesta de /knowledge/* en OpenAPI
// (igual que agent-types.ts); estos tipos reflejan el contrato de
// KnowledgeController en app/api (commit d8d9d28), fechas como string.

export type KnowledgeStatus = "CONFIRMED" | "INFERRED" | "PENDING" | "REJECTED" | "OBSOLETE"
export type KnowledgeLayer = "SEMANTIC" | "EPISODIC" | "STRATEGIC"
export type KnowledgeOrigin = "USER" | "DOCUMENT" | "ACTIVITY" | "AGENT" | "SYSTEM"

export const KNOWLEDGE_STATUSES: KnowledgeStatus[] = [
  "CONFIRMED",
  "INFERRED",
  "PENDING",
  "REJECTED",
  "OBSOLETE",
]
export const KNOWLEDGE_LAYERS: KnowledgeLayer[] = ["SEMANTIC", "EPISODIC", "STRATEGIC"]

export interface KnowledgeNodeSummary {
  id: string
  type: string
  key: string
  label: string
  layer: KnowledgeLayer
  status: KnowledgeStatus
  origin: KnowledgeOrigin
  confidence: number | null
  refEntityType: string | null
  refEntityId: string | null
  updatedAt: string
}

export interface KnowledgeTimelineDay {
  date: string
  SEMANTIC: number
  EPISODIC: number
  STRATEGIC: number
}

export interface KnowledgeOverview {
  totals: { nodes: number; edges: number }
  byStatus: Record<KnowledgeStatus, number>
  byLayer: Record<KnowledgeLayer, number>
  byType: { type: string; total: number; byStatus: Record<KnowledgeStatus, number> }[]
  recent: KnowledgeNodeSummary[]
  timeline: KnowledgeTimelineDay[]
  ledger: { pending: number; failed: number; lastProcessedAt: string | null }
}

export interface KnowledgeNodeListItem extends KnowledgeNodeSummary {
  _count: { outgoing: number; incoming: number }
}

export interface KnowledgeNodeList {
  total: number
  items: KnowledgeNodeListItem[]
}

export interface KnowledgeNodeQuery {
  q?: string
  type?: string
  status?: KnowledgeStatus
  layer?: KnowledgeLayer
  limit?: number
  offset?: number
}

export interface KnowledgeEdge {
  id: string
  fromId: string
  toId: string
  relation: string
  status: KnowledgeStatus
}

export interface KnowledgeAuditEvent {
  id: string
  action: string
  actorType: string
  actorId: string | null
  before: unknown
  after: unknown
  occurredAt: string
}

export interface KnowledgeSourceEvent {
  id: string
  type: string
  occurredAt: string
  processedAt: string | null
  error: string | null
  payload: unknown
}

/** Nodo tal cual lo devuelve PATCH /knowledge/nodes/:id (sin relaciones). */
export interface KnowledgeNode extends KnowledgeNodeSummary {
  value: unknown
  validFrom: string | null
  validTo: string | null
  curatedAt: string | null
  createdAt: string
}

export interface KnowledgeNodeDetail extends KnowledgeNode {
  outgoing: (KnowledgeEdge & { to: KnowledgeNodeSummary })[]
  incoming: (KnowledgeEdge & { from: KnowledgeNodeSummary })[]
  history: KnowledgeAuditEvent[]
  sourceEvents: KnowledgeSourceEvent[]
}

export interface KnowledgeNeighborNode extends KnowledgeNodeSummary {
  depth: number
  x: number
  y: number
}

export interface KnowledgeNeighbors {
  /** id del nodo central (la API devuelve el id, no el nodo) */
  center: string
  nodes: KnowledgeNeighborNode[]
  edges: KnowledgeEdge[]
  truncated: boolean
}

export type KnowledgeCuration =
  | { decision: "CONFIRM" }
  | { decision: "CORRECT"; label: string; value?: unknown }
  | { decision: "REJECT" }
  | { decision: "OBSOLETE" }

export interface KnowledgeProjectResult {
  nodes: number
  edges: number
  obsoleted: number
}

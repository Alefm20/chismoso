import { ANA } from "@/lib/session/session.test-data"
import type {
  KnowledgeAuditEvent,
  KnowledgeNodeDetail,
  KnowledgeNodeListItem,
  KnowledgeNodeSummary,
  KnowledgeOverview,
} from "@/lib/api/knowledge-types"

export const ID_A = "11111111-1111-4111-8111-111111111111"
export const ID_B = "22222222-2222-4222-8222-222222222222"
export const ID_C = "33333333-3333-4333-8333-333333333333"

export const summary = (over: Partial<KnowledgeNodeSummary> = {}): KnowledgeNodeSummary => ({
  id: ID_A,
  type: "PRODUCT",
  key: "product:panel-550",
  label: "Panel 550 W",
  layer: "SEMANTIC",
  status: "CONFIRMED",
  origin: "DOCUMENT",
  confidence: null,
  refEntityType: null,
  refEntityId: null,
  updatedAt: "2026-11-20T10:00:00.000Z",
  ...over,
})

export const listItem = (over: Partial<KnowledgeNodeListItem> = {}): KnowledgeNodeListItem => ({
  ...summary(),
  _count: { outgoing: 2, incoming: 1 },
  ...over,
})

export const history = (over: Partial<KnowledgeAuditEvent> = {}): KnowledgeAuditEvent => ({
  id: "h1",
  action: "knowledge.node.confirm",
  actorType: "PERSON",
  actorId: ANA,
  before: null,
  after: null,
  occurredAt: "2026-11-21T00:00:00.000Z",
  ...over,
})

export const overview: KnowledgeOverview = {
  totals: { nodes: 42, edges: 57 },
  byStatus: { CONFIRMED: 30, INFERRED: 5, PENDING: 3, REJECTED: 1, OBSOLETE: 3 },
  byLayer: { SEMANTIC: 25, EPISODIC: 15, STRATEGIC: 2 },
  byType: [
    {
      type: "PRODUCT",
      total: 12,
      byStatus: { CONFIRMED: 10, INFERRED: 2, PENDING: 0, REJECTED: 0, OBSOLETE: 0 },
    },
    {
      type: "COMPETITOR",
      total: 7,
      byStatus: { CONFIRMED: 7, INFERRED: 0, PENDING: 0, REJECTED: 0, OBSOLETE: 0 },
    },
  ],
  recent: [summary({ id: ID_B, label: "Solar Demo", type: "COMPETITOR", refEntityType: "Competitor" })],
  timeline: Array.from({ length: 30 }, (_, i) => ({
    date: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
    SEMANTIC: i % 3,
    EPISODIC: i % 2,
    STRATEGIC: 0,
  })),
  ledger: { pending: 4, failed: 1, lastProcessedAt: "2026-11-22T08:00:00.000Z" },
}

export const detail = (over: Partial<KnowledgeNodeDetail> = {}): KnowledgeNodeDetail => ({
  ...summary({
    id: ID_B,
    type: "COMPETITOR",
    label: "Solar Demo",
    status: "INFERRED",
    origin: "AGENT",
    confidence: 0.8,
    refEntityType: "Competitor",
    refEntityId: ID_C,
  }),
  value: { zone: "La Habana", hasDelivery: true, brands: ["Demo", "Otra"] },
  validFrom: "2026-01-01T00:00:00.000Z",
  validTo: null,
  curatedAt: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  outgoing: [
    {
      id: "e1",
      fromId: ID_B,
      toId: ID_A,
      relation: "SELLS",
      status: "CONFIRMED",
      to: summary(),
    },
  ],
  incoming: [
    {
      id: "e2",
      fromId: ID_C,
      toId: ID_B,
      relation: "COMPETES_WITH",
      status: "CONFIRMED",
      from: summary({ id: ID_C, type: "Person", key: "me", label: "Yo" }),
    },
  ],
  history: [
    history({ action: "knowledge.node.correct", before: { label: "Solar" }, after: { label: "Solar Demo" } }),
  ],
  sourceEvents: [
    {
      id: "s1",
      type: "KNOWLEDGE_PROPOSED",
      occurredAt: "2026-11-01T00:00:00.000Z",
      processedAt: "2026-11-01T00:01:00.000Z",
      error: null,
      payload: {},
    },
  ],
  ...over,
})

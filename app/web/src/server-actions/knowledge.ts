"use server"

import { revalidatePath } from "next/cache"
import type { ActionResult } from "@/lib/api/api-errors"
import { apiFetch } from "@/lib/api/client"
import {
  KNOWLEDGE_LAYERS,
  KNOWLEDGE_STATUSES,
  type KnowledgeCuration,
  type KnowledgeNeighbors,
  type KnowledgeNode,
  type KnowledgeNodeDetail,
  type KnowledgeNodeList,
  type KnowledgeNodeQuery,
  type KnowledgeOverview,
  type KnowledgeProjectResult,
} from "@/lib/api/knowledge-types"
import { attempt } from "./result"
import { INVALID_PARAMS, isOneOf, isOptionalString, isUuid } from "./validation"

// KnowledgeController no documenta query ni respuestas en OpenAPI: se llama con apiFetch.

export async function getKnowledgeOverview(): Promise<ActionResult<KnowledgeOverview>> {
  return attempt(() => apiFetch<KnowledgeOverview>("/knowledge/overview"))
}

export async function listKnowledgeNodes(
  query: KnowledgeNodeQuery,
): Promise<ActionResult<KnowledgeNodeList>> {
  const { q, type, status, layer, limit = 50, offset = 0 } = query ?? {}
  if (
    !isOptionalString(q, 200) ||
    !isOptionalString(type, 50) ||
    (status !== undefined && !isOneOf(status, KNOWLEDGE_STATUSES)) ||
    (layer !== undefined && !isOneOf(layer, KNOWLEDGE_LAYERS)) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 200 ||
    !Number.isInteger(offset) ||
    offset < 0
  ) {
    return { data: null, error: INVALID_PARAMS }
  }
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (q) params.set("q", q)
  if (type) params.set("type", type)
  if (status) params.set("status", status)
  if (layer) params.set("layer", layer)
  return attempt(() => apiFetch<KnowledgeNodeList>(`/knowledge/nodes?${params}`))
}

export async function getKnowledgeNode(id: string): Promise<ActionResult<KnowledgeNodeDetail>> {
  if (!isUuid(id)) return { data: null, error: INVALID_PARAMS }
  return attempt(() => apiFetch<KnowledgeNodeDetail>(`/knowledge/nodes/${id}`))
}

export async function rebuildKnowledge(): Promise<ActionResult<KnowledgeProjectResult>> {
  const result = await attempt(() =>
    apiFetch<KnowledgeProjectResult>("/knowledge/project", { method: "POST" }),
  )
  if (result.error === null) revalidatePath("/agent")
  return result
}

export async function getKnowledgeNeighbors(
  id: string,
  depth: 1 | 2,
  includeRejected: boolean,
): Promise<ActionResult<KnowledgeNeighbors>> {
  if (!isUuid(id) || (depth !== 1 && depth !== 2) || typeof includeRejected !== "boolean") {
    return { data: null, error: INVALID_PARAMS }
  }
  const params = new URLSearchParams({
    depth: String(depth),
    limit: "150",
    includeRejected: String(includeRejected),
  })
  return attempt(() =>
    apiFetch<KnowledgeNeighbors>(`/knowledge/nodes/${id}/neighbors?${params}`),
  )
}

const DECISIONS = ["CONFIRM", "CORRECT", "REJECT", "OBSOLETE"] as const

export async function curateKnowledgeNode(
  id: string,
  curation: KnowledgeCuration,
): Promise<ActionResult<KnowledgeNode>> {
  if (!isUuid(id) || !curation || !isOneOf(curation.decision, DECISIONS)) {
    return { data: null, error: INVALID_PARAMS }
  }
  let body: KnowledgeCuration
  if (curation.decision === "CORRECT") {
    const label = typeof curation.label === "string" ? curation.label.trim() : ""
    if (!label || label.length > 300) return { data: null, error: INVALID_PARAMS }
    body =
      curation.value === undefined
        ? { decision: "CORRECT", label }
        : { decision: "CORRECT", label, value: curation.value }
  } else {
    body = { decision: curation.decision }
  }
  const result = await attempt(() =>
    apiFetch<KnowledgeNode>(`/knowledge/nodes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  )
  if (result.error === null) revalidatePath("/agent")
  return result
}

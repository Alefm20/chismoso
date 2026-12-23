"use server"

import { revalidatePath } from "next/cache"
import { ApiError } from "@/lib/api/client"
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
import { INVALID_PARAMS, isOneOf, isOptionalString, isUuid } from "./validation"

type Result<T> = { data: T; error: null } | { data: null; error: string }

// KnowledgeController no documenta query ni respuestas en OpenAPI (como
// tasks/audit, ver agent/page.tsx), así que se llama con fetch directo desde
// el servidor; X-Client-Key nunca llega al navegador (DEC-010).
async function knowledgeFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${process.env.API_URL}${path}`, {
    ...init,
    headers: {
      "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
  })
  if (!res.ok) {
    let message = res.statusText
    try {
      const body = (await res.json()) as { message?: unknown }
      if (body?.message) message = String(body.message)
    } catch {
      // cuerpo no JSON: se queda statusText
    }
    throw new ApiError(res.status, message)
  }
  return res.json() as Promise<T>
}

async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { data: await fn(), error: null }
  } catch (err) {
    return { data: null, error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
}

export async function getKnowledgeOverview(): Promise<Result<KnowledgeOverview>> {
  return attempt(() => knowledgeFetch<KnowledgeOverview>("/knowledge/overview"))
}

export async function listKnowledgeNodes(
  query: KnowledgeNodeQuery,
): Promise<Result<KnowledgeNodeList>> {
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
  return attempt(() => knowledgeFetch<KnowledgeNodeList>(`/knowledge/nodes?${params}`))
}

export async function getKnowledgeNode(id: string): Promise<Result<KnowledgeNodeDetail>> {
  if (!isUuid(id)) return { data: null, error: INVALID_PARAMS }
  return attempt(() => knowledgeFetch<KnowledgeNodeDetail>(`/knowledge/nodes/${id}`))
}

export async function rebuildKnowledge(): Promise<Result<KnowledgeProjectResult>> {
  const result = await attempt(() =>
    knowledgeFetch<KnowledgeProjectResult>("/knowledge/project", { method: "POST" }),
  )
  if (result.error === null) revalidatePath("/agent")
  return result
}

export async function getKnowledgeNeighbors(
  id: string,
  depth: 1 | 2,
  includeRejected: boolean,
): Promise<Result<KnowledgeNeighbors>> {
  if (!isUuid(id) || (depth !== 1 && depth !== 2) || typeof includeRejected !== "boolean") {
    return { data: null, error: INVALID_PARAMS }
  }
  const params = new URLSearchParams({
    depth: String(depth),
    limit: "150",
    includeRejected: String(includeRejected),
  })
  return attempt(() =>
    knowledgeFetch<KnowledgeNeighbors>(`/knowledge/nodes/${id}/neighbors?${params}`),
  )
}

const DECISIONS = ["CONFIRM", "CORRECT", "REJECT", "OBSOLETE"] as const

export async function curateKnowledgeNode(
  id: string,
  curation: KnowledgeCuration,
): Promise<Result<KnowledgeNode>> {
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
    knowledgeFetch<KnowledgeNode>(`/knowledge/nodes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  )
  if (result.error === null) revalidatePath("/agent")
  return result
}

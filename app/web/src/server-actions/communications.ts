"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { CommunicationEvent } from "@/lib/api/communication-types"
import type { QueuedSendResult } from "@/lib/api/send-types"
import { INVALID_PARAMS, isUuid } from "./validation"

export async function approveDraft(draftId: string) {
  try {
    unwrap(await api.POST("/approvals", { body: { draftId, channel: "DASHBOARD" } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/communications")
  return { error: null }
}

export async function rejectApproval(approvalId: string) {
  try {
    unwrap(await api.PATCH("/approvals/{id}/reject", { params: { path: { id: approvalId } } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/communications")
  return { error: null }
}

// 201: salió. 202: no falla, queda en cola con la hora más temprana permitida
// (límite diario o por dominio, o fallo transitorio de Gmail).
export async function sendDraft(draftId: string): Promise<{ error: string | null; queued?: QueuedSendResult; attemptId?: string }> {
  let queued: QueuedSendResult | undefined
  try {
    const res = await api.POST("/communications/send/{draftId}", { params: { path: { draftId } } })
    const data = unwrap<unknown>(res)
    if (res.response.status === 202 && (data as QueuedSendResult | null)?.status === "QUEUED") {
      queued = data as QueuedSendResult
    }
  } catch (err) {
    // 502 send_outcome_unknown: no hay fila en la cola; el intento se resuelve desde el borrador.
    if (err instanceof ApiError && err.attemptId) {
      revalidatePath("/communications")
      return { error: err.message, attemptId: err.attemptId }
    }
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/communications")
  return queued ? { error: null, queued } : { error: null }
}

export async function cancelQueuedSend(queueId: string): Promise<{ error: string | null }> {
  if (!isUuid(queueId)) return { error: INVALID_PARAMS }
  try {
    unwrap(await api.POST("/communications/queue/{id}/cancel", { params: { path: { id: queueId } } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/communications")
  return { error: null }
}

// «Salió» / «No salió» sobre un envío de resultado desconocido. La API contesta
// 409 `actually_sent` si «No salió» pero Gmail lo tiene en Enviados (se registra
// como enviado) y 503 `gmail_unavailable` si no puede comprobarlo: unwrap ya
// traduce ambos motivos; `actuallySent` deja a la interfaz refrescar el estado.
export async function resolveSendAttempt(
  attemptId: string,
  outcome: "SENT" | "NOT_SENT",
): Promise<{ error: string | null; actuallySent?: boolean }> {
  if (!isUuid(attemptId)) return { error: INVALID_PARAMS }
  try {
    unwrap(
      await api.POST("/communications/attempts/{id}/resolve", {
        params: { path: { id: attemptId } },
        body: { outcome },
      }),
    )
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 409 && err.reason === "actually_sent") {
        revalidatePath("/communications")
        return { error: err.message, actuallySent: true }
      }
      return { error: err.message }
    }
    return { error: "Error inesperado" }
  }
  revalidatePath("/communications")
  return { error: null }
}

export async function reviseDraft(id: string, subject: string, body: string) {
  try {
    unwrap(
      await api.PATCH("/drafts/{id}/revise", {
        params: { path: { id } },
        body: { subject, body },
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/communications")
  return { error: null }
}

// Eventos de un único borrador, bajo demanda al abrir su detalle (evita el
// N+1 de cargar los eventos de todos los borradores al renderizar la página).
export async function getDraftEvents(draftId: string) {
  if (!isUuid(draftId)) return { data: null, error: INVALID_PARAMS }
  try {
    const data = unwrap<CommunicationEvent[]>(
      await api.GET("/communications/{draftId}/events", { params: { path: { draftId } } }),
    )
    return { data, error: null }
  } catch (err) {
    return { data: null, error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
}

"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { ApplicationStage } from "@/lib/api/application-types"
import type { QueuedSendResult } from "@/lib/api/send-types"
import { EMAIL_TEMPLATE_KEYS } from "@/lib/api/application-package-types"
import { approveDraft, sendDraft } from "./communications"
import { INVALID_PARAMS, isOneOf, isOptionalString, isUuid } from "./validation"

export async function updateApplicationStage(id: string, stage: ApplicationStage) {
  try {
    unwrap(
      await api.PATCH("/applications/{id}/stage", {
        params: { path: { id } },
        body: { stage },
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/applications")
  return { error: null }
}

export async function updateFollowUpStatus(id: string, status: "DONE" | "SKIPPED") {
  try {
    unwrap(
      await api.PATCH("/follow-ups/{id}", {
        params: { path: { id } },
        body: { status },
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/applications")
  return { error: null }
}

// B2 · Paquete de la candidatura. Cambiar de plantilla revisa el borrador (versión nueva): la
// aprobación se rehace. El HTML nunca se envía desde aquí: sale de texto + plantilla en la API.
export async function changeEmailTemplate(applicationId: string, draftId: string, templateKey: string): Promise<{ error: string | null; draftId?: string }> {
  if (!isUuid(applicationId) || !isUuid(draftId) || !isOneOf(templateKey, EMAIL_TEMPLATE_KEYS)) return { error: INVALID_PARAMS }
  let next: { id?: string } | undefined
  try {
    next = unwrap<{ id?: string }>(await api.PATCH("/drafts/{id}/revise", { params: { path: { id: draftId } }, body: { templateKey } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath(`/applications/${applicationId}`)
  return { error: null, draftId: next?.id }
}

// Aprobar desde la vista previa: la persona aprueba el contenido exacto (texto, plantilla y PDF).
export async function approveApplicationEmail(applicationId: string, draftId: string): Promise<{ error: string | null }> {
  if (!isUuid(applicationId) || !isUuid(draftId)) return { error: INVALID_PARAMS }
  const res = await approveDraft(draftId)
  revalidatePath(`/applications/${applicationId}`)
  return res
}

export async function sendApplicationEmail(
  applicationId: string,
  draftId: string,
): Promise<{ error: string | null; queued?: QueuedSendResult; attemptId?: string }> {
  if (!isUuid(applicationId) || !isUuid(draftId)) return { error: INVALID_PARAMS }
  const res = await sendDraft(draftId)
  revalidatePath(`/applications/${applicationId}`)
  return res
}

// Solo la persona presenta el formulario. Sin confirmación del ATS queda «sin confirmación».
export async function markAttemptPresented(applicationId: string, attemptId: string, atsConfirmationMessageId?: string): Promise<{ error: string | null }> {
  if (!isUuid(applicationId) || !isUuid(attemptId) || !isOptionalString(atsConfirmationMessageId, 200)) return { error: INVALID_PARAMS }
  const id = atsConfirmationMessageId?.trim()
  try {
    unwrap(
      await api.PATCH("/applications/{id}/attempts/{attemptId}/presented", {
        params: { path: { id: applicationId, attemptId } },
        body: id ? { atsConfirmationMessageId: id } : {},
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath(`/applications/${applicationId}`)
  revalidatePath("/applications")
  return { error: null }
}

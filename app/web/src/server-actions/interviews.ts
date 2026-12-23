"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import { reasonMessage } from "@/lib/api/api-errors"
import { OTHER_COMPANY_HINT, type Interview, type ThankYouChannel } from "@/lib/api/interview-types"
import { INVALID_PARAMS, isUuid } from "./validation"

type Result<T = undefined> = { error: string | null; data?: T }

// Textos propios en español: no se muestra el mensaje en inglés de la API.
// Mapea por motivo (si lo hay) y, si no, por estado HTTP.
function interviewErrorText(err: unknown): string {
  if (!(err instanceof ApiError)) return "Error inesperado"
  if (err.reason) {
    const byReason = reasonMessage(err.reason)
    if (byReason) return byReason
  }
  switch (err.status) {
    case 400:
      return "Datos no válidos: revisa los campos del formulario."
    case 404:
      return "No se encontró la entrevista, la candidatura o la propuesta."
    case 409:
      return "La acción no es posible en el estado actual (la entrevista ya está hecha o cancelada, o la propuesta ya se resolvió). Recarga la página."
    default:
      return "No se pudo completar la acción. Inténtalo de nuevo."
  }
}
const fail = (err: unknown): { error: string } => ({ error: interviewErrorText(err) })

function refresh(id?: string) {
  revalidatePath("/interviews")
  if (id) revalidatePath(`/interviews/${id}`)
  revalidatePath("/applications")
}

export async function createInterview(body: Record<string, unknown>): Promise<Result<Interview>> {
  if (!isUuid(body?.applicationId)) return { error: INVALID_PARAMS }
  try {
    const data = unwrap<Interview>(await api.POST("/interviews", { body: body as never }))
    refresh()
    return { error: null, data }
  } catch (err) {
    return fail(err)
  }
}

export async function updateInterview(id: string, body: Record<string, unknown>): Promise<Result<Interview>> {
  if (!isUuid(id)) return { error: INVALID_PARAMS }
  try {
    const data = unwrap<Interview>(await api.PATCH("/interviews/{id}", { params: { path: { id } }, body: body as never }))
    refresh(id)
    return { error: null, data }
  } catch (err) {
    return fail(err)
  }
}

export async function cancelInterview(id: string): Promise<Result> {
  if (!isUuid(id)) return { error: INVALID_PARAMS }
  try {
    unwrap(await api.POST("/interviews/{id}/cancel", { params: { path: { id } } }))
    refresh(id)
    return { error: null }
  } catch (err) {
    return fail(err)
  }
}

export async function markInterviewDone(id: string): Promise<Result> {
  if (!isUuid(id)) return { error: INVALID_PARAMS }
  try {
    unwrap(await api.POST("/interviews/{id}/done", { params: { path: { id } } }))
    refresh(id)
    return { error: null }
  } catch (err) {
    return fail(err)
  }
}

// `otherCompany`: la API rechazó (400) una candidatura de otra empresa que la
// del correo; la persona puede reintentar con allowOtherCompany.
export async function confirmProposal(
  id: string,
  body: Record<string, unknown>,
): Promise<Result<Interview> & { otherCompany?: boolean }> {
  if (!isUuid(id) || !isUuid(body?.applicationId)) return { error: INVALID_PARAMS }
  try {
    const data = unwrap<Interview>(
      await api.POST("/interviews/proposals/{id}/confirm", { params: { path: { id } }, body: body as never }),
    )
    refresh()
    return { error: null, data }
  } catch (err) {
    // El 400 de confirmar es, en la práctica, «otra empresa»; la subcadena queda de respaldo.
    if (err instanceof ApiError && (err.status === 400 || err.message.includes(OTHER_COMPANY_HINT))) {
      return {
        error: "Esta candidatura es de otra empresa distinta a la del correo. Si es correcta, confirma igualmente.",
        otherCompany: true,
      }
    }
    return fail(err)
  }
}

export async function discardProposal(id: string): Promise<Result> {
  if (!isUuid(id)) return { error: INVALID_PARAMS }
  try {
    unwrap(await api.POST("/interviews/proposals/{id}/discard", { params: { path: { id } } }))
    refresh()
    return { error: null }
  } catch (err) {
    return fail(err)
  }
}

// 409 con `channels`: no hay canal conocido; la persona elige uno y se reintenta.
export async function prepareThankYou(
  id: string,
  recipientChannelId?: string,
): Promise<Result<{ draftId: string }> & { channels?: ThankYouChannel[] }> {
  if (!isUuid(id) || (recipientChannelId !== undefined && !isUuid(recipientChannelId))) return { error: INVALID_PARAMS }
  try {
    const res = await api.POST("/interviews/{id}/thank-you", {
      params: { path: { id } },
      body: (recipientChannelId ? { recipientChannelId } : {}) as never,
    })
    if (res.response.status === 409) {
      const channels = (res.error as { channels?: ThankYouChannel[] } | undefined)?.channels
      if (Array.isArray(channels)) {
        return { error: "No hay un canal de contacto conocido: elige a quién va el agradecimiento.", channels }
      }
    }
    const draft = unwrap<{ id: string }>(res)
    revalidatePath("/communications")
    return { error: null, data: { draftId: draft.id } }
  } catch (err) {
    return fail(err)
  }
}

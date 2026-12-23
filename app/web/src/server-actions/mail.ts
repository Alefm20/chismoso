"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type {
  MailContactPage,
  MailFilter,
  MailMessagePage,
  MailOAuthStart,
  MailSyncResult,
} from "@/lib/api/mail-types"
import {
  INVALID_PARAMS,
  isGoogleConsentUrl,
  isOneOf,
  isOptionalString,
  isUuid,
} from "./validation"

const FILTERS = ["all", "unread", "pending"] as const
const CURSOR_MAX = 500
const Q_MAX = 200

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Error inesperado"
}

export async function listMailContacts(query: {
  q?: string
  filter?: MailFilter
  cursor?: string
}): Promise<{ data: MailContactPage | null; error: string | null }> {
  if (
    !isOptionalString(query.q, Q_MAX) ||
    !isOptionalString(query.cursor, CURSOR_MAX) ||
    (query.filter !== undefined && !isOneOf(query.filter, FILTERS))
  ) {
    return { data: null, error: INVALID_PARAMS }
  }
  try {
    const data = unwrap(
      await api.GET("/mail/contacts", {
        params: { query: { q: query.q || undefined, filter: query.filter, cursor: query.cursor } },
      }),
    )
    return { data, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

export async function listContactMessages(
  contactId: string,
  cursor?: string,
): Promise<{ data: MailMessagePage | null; error: string | null }> {
  if (!isUuid(contactId) || !isOptionalString(cursor, CURSOR_MAX)) {
    return { data: null, error: INVALID_PARAMS }
  }
  try {
    const data = unwrap(
      await api.GET("/mail/contacts/{id}/messages", {
        params: { path: { id: contactId }, query: { cursor } },
      }),
    )
    return { data, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

export async function markMessageRead(messageId: string, read: boolean) {
  if (!isUuid(messageId) || typeof read !== "boolean") return { error: INVALID_PARAMS }
  try {
    unwrap(
      await api.PATCH("/mail/messages/{id}/read", {
        params: { path: { id: messageId } },
        body: { read },
      }),
    )
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/communications")
  return { error: null }
}

export async function syncMailbox(): Promise<{ data: MailSyncResult | null; error: string | null }> {
  try {
    const data = unwrap(await api.POST("/mail/sync"))
    revalidatePath("/communications")
    return { data, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

// La URL de consentimiento se pide con X-Client-Key (solo servidor: la clave
// nunca llega al navegador) y se redirige el navegador a Google. redirect()
// lanza una excepción de control, así que va fuera del try/catch.
export async function connectGmail(): Promise<{ error: string | null }> {
  let url: string
  try {
    // /mail/oauth/start no documenta su respuesta en OpenAPI: se tipa a mano.
    url = unwrap<MailOAuthStart>(
      (await api.GET("/mail/oauth/start")) as {
        data?: MailOAuthStart
        error?: unknown
        response: Response
      },
    ).url
  } catch (err) {
    return { error: errorMessage(err) }
  }
  if (!isGoogleConsentUrl(url)) return { error: "URL de consentimiento inesperada" }
  redirect(url)
}

"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { DoNotContactKind, DoNotContactReason } from "@/lib/api/send-types"
import { INVALID_PARAMS, isUuid } from "./validation"

type Result = { error: string | null }

export async function addDoNotContact(input: {
  value: string
  kind?: DoNotContactKind
  reason: DoNotContactReason
  note?: string
}): Promise<Result> {
  try {
    unwrap(await api.POST("/do-not-contact", { body: input }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/settings")
  return { error: null }
}

export async function removeDoNotContact(id: string): Promise<Result> {
  if (!isUuid(id)) return { error: INVALID_PARAMS }
  try {
    unwrap(await api.DELETE("/do-not-contact/{id}", { params: { path: { id } } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/settings")
  return { error: null }
}

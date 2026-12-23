"use server"

import { revalidatePath } from "next/cache"
import type { AppNotification } from "@/lib/api/autonomy-types"
import { apiFetch } from "@/lib/api/client"
import { attempt } from "./result"

// El navegador lee las notificaciones a través de estas actions (DEC-087: solo dashboard).

export async function getUnreadCount(): Promise<{ data: number | null; error: string | null }> {
  return attempt(async () => (await apiFetch<{ unread: number }>("/notifications/unread-count")).unread)
}

export async function listNotifications(
  opts: { unread?: boolean; limit?: number } = {},
): Promise<{ data: AppNotification[] | null; error: string | null }> {
  const params = new URLSearchParams()
  if (opts?.unread) params.set("unread", "true")
  if (opts?.limit) params.set("limit", String(opts.limit))
  const qs = params.toString()
  return attempt(() => apiFetch<AppNotification[]>(`/notifications${qs ? `?${qs}` : ""}`))
}

export async function markNotificationRead(id: string): Promise<{ error: string | null }> {
  const { error } = await attempt(() => apiFetch(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" }))
  if (error === null) revalidatePath("/notifications")
  return { error }
}

export async function markAllNotificationsRead(): Promise<{
  data: { marked: number } | null
  error: string | null
}> {
  const result = await attempt(() => apiFetch<{ marked: number }>("/notifications/read-all", { method: "POST" }))
  if (result.error === null) revalidatePath("/notifications")
  return result
}

"use server"

import { revalidatePath } from "next/cache"
import type { AppNotification } from "@/lib/api/autonomy-types"

// Las notificaciones requieren la clave web, que solo vive en el servidor:
// el navegador las lee a través de estas actions (DEC-087: solo dashboard).
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${process.env.API_URL}${path}`, {
    ...init,
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Error de la API (${res.status})`)
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

function message(err: unknown) {
  return err instanceof Error ? err.message : "Error inesperado"
}

export async function getUnreadCount(): Promise<{ data: number | null; error: string | null }> {
  try {
    const { unread } = await request<{ unread: number }>("/notifications/unread-count")
    return { data: unread, error: null }
  } catch (err) {
    return { data: null, error: message(err) }
  }
}

export async function listNotifications(
  opts: { unread?: boolean; limit?: number } = {},
): Promise<{ data: AppNotification[] | null; error: string | null }> {
  const params = new URLSearchParams()
  if (opts.unread) params.set("unread", "true")
  if (opts.limit) params.set("limit", String(opts.limit))
  const qs = params.toString()
  try {
    const data = await request<AppNotification[]>(`/notifications${qs ? `?${qs}` : ""}`)
    return { data, error: null }
  } catch (err) {
    return { data: null, error: message(err) }
  }
}

export async function markNotificationRead(id: string): Promise<{ error: string | null }> {
  try {
    await request(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" })
  } catch (err) {
    return { error: message(err) }
  }
  revalidatePath("/notifications")
  return { error: null }
}

export async function markAllNotificationsRead(): Promise<{
  data: { marked: number } | null
  error: string | null
}> {
  let data: { marked: number }
  try {
    data = await request<{ marked: number }>("/notifications/read-all", { method: "POST" })
  } catch (err) {
    return { data: null, error: message(err) }
  }
  revalidatePath("/notifications")
  return { data, error: null }
}

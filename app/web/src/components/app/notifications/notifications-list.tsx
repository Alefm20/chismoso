"use client"

import { useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { AppNotification } from "@/lib/api/autonomy-types"
import { relativeTime } from "@/components/app/summary/summary-format"
import { markAllNotificationsRead, markNotificationRead } from "@/server-actions/notifications"
import { NotificationIcon } from "./severity"
import { notificationHref } from "./notification-meta"

export function NotificationsList({
  notifications,
  filter,
}: {
  notifications: AppNotification[]
  filter: "all" | "unread"
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const hasUnread = notifications.some((n) => !n.readAt)

  function markRead(id: string) {
    startTransition(async () => {
      const res = await markNotificationRead(id)
      if (res.error) toast.error(res.error)
      else router.refresh()
    })
  }

  function markAll() {
    startTransition(async () => {
      const res = await markAllNotificationsRead()
      if (res.error) toast.error(res.error)
      else {
        toast.success(`${res.data?.marked ?? 0} marcadas como leídas`)
        router.refresh()
      }
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Filtro" className="flex gap-1">
          <Button variant={filter === "all" ? "secondary" : "ghost"} size="sm" nativeButton={false} render={<Link href="/notifications" />}>
            Todas
          </Button>
          <Button variant={filter === "unread" ? "secondary" : "ghost"} size="sm" nativeButton={false} render={<Link href="/notifications?filter=unread" />}>
            No leídas
          </Button>
        </nav>
        <Button variant="outline" size="sm" onClick={markAll} disabled={pending || !hasUnread}>
          Marcar todas como leídas
        </Button>
      </div>

      {notifications.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {filter === "unread" ? "No tienes notificaciones sin leer." : "Todavía no hay notificaciones."}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {notifications.map((n) => {
            const href = notificationHref(n)
            return (
            <li key={n.id} className="flex gap-3 px-4 py-3">
              <NotificationIcon notification={n} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className={n.readAt ? "text-sm" : "text-sm font-semibold"}>
                  {href ? <Link href={href} className="hover:underline">{n.title}</Link> : n.title}
                </p>
                {n.body && <p className="text-sm text-muted-foreground">{n.body}</p>}
                <p className="text-xs text-muted-foreground">{relativeTime(n.createdAt)}</p>
              </div>
              {!n.readAt && (
                <Button variant="ghost" size="sm" onClick={() => markRead(n.id)} disabled={pending}>
                  Marcar como leída
                </Button>
              )}
            </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

"use client"

import { useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BellIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { AppNotification } from "@/lib/api/autonomy-types"
import { canOpen } from "@/components/app/nav/nav.config"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { EmptyState } from "@/components/ui/empty-state"
import { markAllNotificationsRead, markNotificationRead } from "@/server-actions/notifications"
import { SeverityIcon } from "./severity"
import { kindLabel, notificationHref, notificationWhen } from "./notification-meta"

export function NotificationsList({
  notifications,
  filter,
}: {
  notifications: AppNotification[]
  filter: "all" | "unread"
}) {
  const router = useRouter()
  const { can } = usePermissions()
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
        <EmptyState
          icon={<BellIcon />}
          title={filter === "unread" ? "No tienes avisos sin leer" : "Todavía no hay avisos"}
          description="Aquí llegan los cambios de precio de la competencia, las webs que dejan de leerse y lo que espera una decisión."
        />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {notifications.map((n) => {
            const target = notificationHref(n)
            const href = target && canOpen(target, can) ? target : null
            return (
            <li key={n.id} className="flex flex-wrap gap-3 px-4 py-3">
              <SeverityIcon severity={n.severity} className="mt-0.5" />
              <div className="min-w-0 flex-1 basis-48">
                <p className={n.readAt ? "text-sm break-words" : "text-sm font-semibold break-words"}>
                  {href ? <Link href={href} onClick={() => !n.readAt && markRead(n.id)} className="underline-offset-4 hover:underline">{n.title}</Link> : n.title}
                </p>
                {n.body && <p className="text-sm break-words text-muted-foreground">{n.body}</p>}
                <p className="text-xs text-muted-foreground">
                  {kindLabel(n.kind)} · {notificationWhen(n)}
                </p>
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

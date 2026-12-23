"use client"

import { useCallback, useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { BellIcon } from "lucide-animated"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { AppNotification } from "@/lib/api/autonomy-types"
import { canOpen } from "@/components/app/nav/nav.config"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { SeverityIcon } from "@/components/app/notifications/severity"
import { notificationHref, notificationWhen } from "@/components/app/notifications/notification-meta"
import {
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/server-actions/notifications"

const REFRESH_MS = 30_000
const LATEST = 8

// Campana del dashboard (DEC-087): contador de no leídas, refrescado al
// navegar y cada 30 s, con las últimas notificaciones en un desplegable.
export function NotificationsBell() {
  const pathname = usePathname()
  const router = useRouter()
  const { can } = usePermissions()
  const [unread, setUnread] = useState(0)
  const [items, setItems] = useState<AppNotification[]>([])
  const [listState, setListState] = useState<"idle" | "loading" | "error" | "ready">("idle")
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  // El setState va en el callback de la promesa, no síncrono en el efecto.
  const refreshCount = useCallback(() => {
    // Con la pestaña oculta no se pregunta: ya se refresca al volver o navegar.
    if (typeof document !== "undefined" && document.hidden) return
    void getUnreadCount().then((res) => {
      // Un fallo del contador conserva el último valor conocido (no es crítico).
      if (res.data !== null && res.data !== undefined) setUnread(res.data)
    })
  }, [])

  const loadList = useCallback(async () => {
    setListState("loading")
    const res = await listNotifications({ limit: LATEST })
    if (res.data) {
      setItems(res.data)
      setListState("ready")
    } else {
      setListState("error")
    }
  }, [])

  useEffect(() => {
    refreshCount()
  }, [pathname, refreshCount])

  useEffect(() => {
    const t = setInterval(refreshCount, REFRESH_MS)
    return () => clearInterval(t)
  }, [refreshCount])

  function onOpenChange(next: boolean) {
    setOpen(next)
    if (next) void loadList()
  }

  function onSelect(n: AppNotification) {
    startTransition(async () => {
      if (!n.readAt) {
        const res = await markNotificationRead(n.id)
        if (res.error) toast.error(`No se pudo marcar como leída: ${res.error}`)
        else setUnread((u) => Math.max(0, u - 1))
      }
      setOpen(false)
      const href = notificationHref(n)
      // Sin permiso para la pantalla del aviso, la lista completa.
      router.push(href && canOpen(href, can) ? href : "/notifications")
    })
  }

  function onMarkAll() {
    startTransition(async () => {
      const res = await markAllNotificationsRead()
      if (res.error) {
        toast.error(`No se pudieron marcar como leídas: ${res.error}`)
      } else {
        setUnread(0)
        setItems((list) => list.map((n) => (n.readAt ? n : { ...n, readAt: new Date().toISOString() })))
      }
    })
  }

  const label = unread > 0 ? `Notificaciones (${unread} sin leer)` : "Notificaciones"

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label={label} className="relative" />}>
        <BellIcon size={20} />
        {unread > 0 && (
          <span
            data-testid="unread-badge"
            aria-hidden
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-white"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        aria-label="Notificaciones"
        className="w-[min(calc(100vw-2rem),380px)] gap-0 p-0"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Notificaciones</h2>
          <Button variant="ghost" size="sm" onClick={onMarkAll} disabled={pending || unread === 0}>
            Marcar todas como leídas
          </Button>
        </div>
        {listState === "loading" && items.length === 0 ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">Cargando…</p>
        ) : listState === "error" ? (
          <p role="alert" className="px-4 py-6 text-center text-sm text-destructive">
            No se pudieron cargar las notificaciones.
          </p>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">No hay notificaciones.</p>
        ) : (
          <ul className="max-h-[min(60vh,480px)] overflow-y-auto">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => onSelect(n)}
                  disabled={pending}
                  className="flex w-full gap-3 px-4 py-2.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <SeverityIcon severity={n.severity} className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    <span className={n.readAt ? "block text-sm" : "block text-sm font-semibold"}>{n.title}</span>
                    {n.body && <span className="block text-xs text-muted-foreground">{n.body}</span>}
                    <span className="block text-xs text-muted-foreground">{notificationWhen(n)}</span>
                  </span>
                  {!n.readAt && <span aria-label="Sin leer" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-border px-4 py-2 text-center">
          <Link href="/notifications" onClick={() => setOpen(false)} className="text-sm font-medium text-primary hover:underline">
            Ver todas
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  )
}

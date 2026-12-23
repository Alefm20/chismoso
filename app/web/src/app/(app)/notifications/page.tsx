import { Suspense } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { NotificationsList } from "@/components/app/notifications/notifications-list"
import { listNotifications } from "@/server-actions/notifications"
import { PageGuard } from "@/components/app/access/page-guard"

// searchParams se espera dentro del Suspense (cacheComponents: fuera bloquea
// el prerender de la página).
async function NotificationsData({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter: raw } = await searchParams
  const filter = raw === "unread" ? "unread" : "all"
  const res = await listNotifications({ unread: filter === "unread" })
  // Sin error.tsx en la app: el fallo se muestra en la propia página.
  if (res.error || !res.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No se pudieron cargar las notificaciones: {res.error ?? "respuesta vacía"}
      </p>
    )
  }
  return <NotificationsList notifications={res.data} filter={filter} />
}

export default function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>
}) {
  return (
    <PageGuard permission="avisos.ver">
      <RevealGroup className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Notificaciones</h1>
          <p className="text-sm text-muted-foreground">
            Avisos del sistema y del agente: aprobaciones y propuestas pendientes, ejecuciones
            fallidas, presupuestos agotados, objetivos completados y parada de emergencia.
          </p>
        </div>

        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <NotificationsData searchParams={searchParams} />
        </Suspense>
      </RevealGroup>
    </PageGuard>
  )
}

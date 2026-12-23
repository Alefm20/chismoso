import { Suspense } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { NotificationsList } from "@/components/app/notifications/notifications-list"
import { listNotifications } from "@/server-actions/notifications"
import { RefreshError } from "@/components/app/access/refresh-error"
import { PageGuard } from "@/components/app/access/page-guard"

// searchParams se espera dentro del Suspense (cacheComponents: fuera bloquea
// el prerender de la página).
async function NotificationsData({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter: raw } = await searchParams
  const filter = raw === "unread" ? "unread" : "all"
  const res = await listNotifications({ unread: filter === "unread" })
  // Sin error.tsx en la app: el fallo se muestra en la propia página.
  if (res.error || !res.data) {
    return <RefreshError title="No se pudieron cargar los avisos" description={res.error ?? "La respuesta llegó vacía."} />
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
            Cambios de precio de la competencia, webs que dejan de leerse, lo que espera una decisión y
            los avisos del agente. Solo salen los de lo que tu rol te deja ver.
          </p>
        </div>

        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <NotificationsData searchParams={searchParams} />
        </Suspense>
      </RevealGroup>
    </PageGuard>
  )
}

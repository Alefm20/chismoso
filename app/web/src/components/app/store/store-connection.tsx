"use client"
// Conexión con TioDomin: si funciona, qué le falta, cómo fue la última lectura y desde cuándo hay
// historial. Las credenciales están en el servidor: aquí ni se escriben ni se enseñan.
import { useState } from "react"
import { RefreshCwIcon, TriangleAlertIcon } from "lucide-react"
import { toast } from "sonner"
import { CUBA, plural } from "@/components/app/market/market-utils"
import { Can } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { PageHeader } from "@/components/ds/states/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useApiQuery } from "@/hooks/use-api-query"
import { useReloadWhile } from "@/hooks/use-reload-while"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { StoreRun, StoreStatus } from "@/lib/api/store-types"
import { formatZonedDateTime } from "@/lib/date"
import { formatDay } from "@/lib/fx/rates"
import { getStoreStatus, requestStoreSync } from "@/server-actions/store"
import { groupIssues, NO_ACCOUNT, readStateText, runStatus, sentence, STATE } from "./store-labels"
import { StorePending } from "./store-pending"
import { StoreProductsTable } from "./store-products-table"

const isConfigured = (s: StoreStatus) => s.state !== "SIN_CONFIGURAR" && s.state !== "CONFIGURACION_INVALIDA"

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  )
}

function SyncButton({ status, onChange }: { status: StoreStatus; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  async function sync() {
    setBusy(true)
    try {
      unwrapAction(await requestStoreSync())
      toast.success("Lectura pedida: empezará en un minuto, más o menos")
      await onChange()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  if (!isConfigured(status)) return null
  return (
    <Can permission="tienda.configurar">
      <Button disabled={busy || status.running !== null} onClick={() => void sync()}>
        <RefreshCwIcon aria-hidden />
        {status.running ? (status.running.queued ? "Lectura en espera" : "Leyendo la tienda…") : "Leer ahora"}
      </Button>
    </Can>
  )
}

function LastRun({ run, created }: { run: StoreRun; /** null: no se sabe. */ created: number | null }) {
  const issues = groupIssues(run.errors)
  return (
    <InfoCard
      title="Última lectura"
      items={[
        { label: "Resultado", value: <Badge variant={run.status === "FALLIDA" ? "destructive" : "secondary"}>{runStatus(run)}</Badge> },
        { label: "Terminó", value: run.endedAt ? formatZonedDateTime(run.endedAt, CUBA) : undefined },
        { label: "Productos vistos", value: run.productsSeen },
        { label: "Productos nuevos creados", value: created ?? undefined },
        { label: "Productos y precios", value: readStateText(run.catalogState) },
        { label: "Existencias y vendidos", value: readStateText(run.inventoryState) },
      ]}
    >
      {issues.length > 0 && (
        <ul aria-label="Qué falló" className="flex flex-col divide-y rounded-lg border text-sm">
          {issues.map((i) => (
            <li key={i.message} className="flex flex-col gap-1 p-3">
              <p className="font-medium">
                {i.message}
                {i.count > 1 && <span className="font-normal text-muted-foreground"> {i.count} veces.</span>}
              </p>
              {i.hint && <p className="text-muted-foreground">{i.hint}</p>}
            </li>
          ))}
        </ul>
      )}
    </InfoCard>
  )
}

export function StoreConnection({ status }: { status: StoreStatus }) {
  const { label, text, problem } = STATE[status.state]
  const { total, unlinked } = status.products
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <InfoCard
        title="Estado"
        description={text}
        items={[
          { label: "Conexión", value: <Badge variant={problem ? "destructive" : "secondary"}>{label}</Badge> },
          { label: "Última lectura buena", value: status.lastSyncAt ? formatZonedDateTime(status.lastSyncAt, CUBA) : "Ninguna todavía" },
          { label: "Hay historial desde", value: status.historySince ? formatDay(status.historySince) : "Empieza con la primera lectura" },
          { label: "Moneda de la tienda", value: status.currency ?? undefined },
          { label: "Productos leídos", value: total },
          { label: "Sin unir con tu catálogo", value: unlinked },
        ]}
      >
        {status.configurationError && <Notice>{sentence(status.configurationError)}</Notice>}
        {isConfigured(status) && !status.hasAccount && <Notice>{NO_ACCOUNT}</Notice>}
        {status.state === "CON_ERROR" && status.lastError && <Notice>{sentence(status.lastError)}</Notice>}
        {unlinked > 0 && <p className="text-sm text-muted-foreground">{plural(unlinked, "producto no está unido", "productos no están unidos")} con tu catálogo. Son los combos, los que separaste, los que coinciden con uno archivado y los que esperan a que decidas.</p>}
      </InfoCard>
      {status.lastRun && <LastRun run={status.lastRun} created={status.products.createdLastRun} />}
    </div>
  )
}

export function StoreScreen() {
  const query = useApiQuery(async () => unwrapAction(await getStoreStatus()))
  const status = query.data
  useReloadWhile(Boolean(status?.running), query.reload)

  if (query.status === 403) return <NoPermission />
  const header = <PageHeader title="Conexión TioDomin" description="Lo que vendes en TioDomin se registra solo en Productos con cada lectura. Solo se lee: allí no se cambia nada." actions={status && <SyncButton status={status} onChange={query.reload} />} />
  if (!status) {
    return (
      <div className="flex flex-col">
        {header}
        {query.error ? <ErrorState title="No se pudo ver la conexión" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} /> : <LoadingState rows={5} label="Cargando la conexión" />}
      </div>
    )
  }
  return (
    <Tabs defaultValue="status">
      <TabsList aria-label="Qué ver">
        <TabsTrigger value="status">Conexión</TabsTrigger>
        <TabsTrigger value="products">Productos</TabsTrigger>
      </TabsList>
      <TabsContent value="status" className="pt-4">
        {header}
        <div className="flex flex-col gap-4">
          <StoreConnection status={status} />
          {status.products.pending > 0 && <StorePending readId={status.lastRun?.id ?? null} onChange={query.reload} />}
        </div>
      </TabsContent>
      <TabsContent value="products" reveal={false} className="min-w-0 pt-4">
        <StoreProductsTable readId={status.lastRun?.id ?? null} onChange={query.reload} />
      </TabsContent>
    </Tabs>
  )
}

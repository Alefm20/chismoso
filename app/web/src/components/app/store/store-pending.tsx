"use client"
// Artículos de TioDomin que se parecen a un producto nuestro: la lectura no los crea hasta que una
// persona dice si son el mismo.
import { useState } from "react"
import { LinkIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { plural } from "@/components/app/market/market-utils"
import { Can } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { Button } from "@/components/ui/button"
import { useApiQuery } from "@/hooks/use-api-query"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { StoreProduct } from "@/lib/api/store-types"
import { createFromStore, linkStoreProduct, listStoreProducts } from "@/server-actions/store"

const SHOWN = 100

function PendingRow({ product: p, onDecided }: { product: StoreProduct; onDecided: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const ours = p.pending
  if (!ours) return null

  async function decide(save: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await save()
      toast.success(done)
      await onDecided()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
      <dl className="grid min-w-0 gap-1 wrap-anywhere">
        <div>
          <dt className="text-xs text-muted-foreground">En TioDomin</dt>
          <dd className="font-medium">
            {p.name}
            {p.sku && <span className="font-normal text-muted-foreground"> · SKU {p.sku}</span>}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Tu producto</dt>
          <dd>
            {ours.name}
            <span className="text-muted-foreground">
              {" "}
              · SKU {ours.sku}
              {ours.archived && " · archivado"}
            </span>
          </dd>
        </div>
      </dl>
      <Can permission="tienda.configurar">
        <span className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} aria-label={`Es el mismo: ${p.name}`} onClick={() => void decide(async () => unwrapAction(await linkStoreProduct(p.id, ours.id)), "Productos unidos")}>
            <LinkIcon aria-hidden />
            Es el mismo
          </Button>
          <Button size="sm" variant="outline" disabled={busy} aria-label={`Es otro: ${p.name}`} onClick={() => void decide(async () => unwrapAction(await createFromStore(p.id)), "Producto creado")}>
            <PlusIcon aria-hidden />
            Es otro
          </Button>
        </span>
      </Can>
    </li>
  )
}

/** `readId`: la última lectura; al cambiar, se pide la lista otra vez. */
export function StorePending({ readId, onChange }: { readId: string | null; onChange: () => Promise<void> }) {
  const query = useApiQuery(async () => unwrapAction(await listStoreProducts({ pending: "true", page: 1, pageSize: SHOWN })), [readId])
  if (query.error) return <ErrorState title="No se pudieron ver los pendientes" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
  if (!query.data) return <LoadingState rows={2} label="Cargando los pendientes" />
  const { items, total } = query.data
  if (items.length === 0) return null
  return (
    <InfoCard
      title="¿Es el mismo producto?"
      description={`${plural(total, "artículo de TioDomin se parece", "artículos de TioDomin se parecen")} a un producto tuyo. «Es el mismo» los une; «Es otro» lo crea en Productos.`}
    >
      <ul aria-label="Pendientes de decidir" className="flex flex-col divide-y rounded-lg border text-sm">
        {items.map((p) => (
          <PendingRow key={p.id} product={p} onDecided={async () => void (await Promise.all([query.reload(), onChange()]))} />
        ))}
      </ul>
      {total > items.length && <p className="text-sm text-muted-foreground">Se enseñan los primeros {items.length}. Al decidirlos saldrán los demás.</p>}
    </InfoCard>
  )
}

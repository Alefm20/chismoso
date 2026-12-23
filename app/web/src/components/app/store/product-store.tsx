"use client"
// Pestaña «En TioDomin» de la ficha de un producto: a cuánto lo vendemos allí y cómo ha cambiado.
import Link from "next/link"
import { StoreIcon } from "lucide-react"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { buttonVariants } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import { formatPrice } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"
import { cn } from "@/lib/utils"
import { listStoreProducts } from "@/server-actions/store"
import { StoreEvolution } from "./store-evolution"
import { paidText, PRESENCE, stockText, warningTexts } from "./store-labels"

/** Solo se pinta con `tienda.ver`, y al abrir la pestaña. */
export function ProductStore({ productId }: { productId: string }) {
  const products = useApiQuery(async () => unwrapAction(await listStoreProducts({ productId, page: 1, pageSize: 100 })), [productId])
  if (products.status === 403) return <NoPermission />
  if (products.error) return <ErrorState description={products.error} onRetry={() => void products.reload()} retrying={products.loading} />
  if (!products.data) return <LoadingState rows={4} label="Cargando los datos de TioDomin" />
  if (products.data.items.length === 0) {
    return (
      <EmptyState
        icon={<StoreIcon />}
        title="No está unido a ningún producto de TioDomin"
        description="Búscalo entre los productos de la tienda y únelo para ver aquí su precio y sus existencias."
        action={
          <Link href="/settings/tiodomin" className={cn(buttonVariants({ variant: "outline" }))}>
            Ir a Conexión TioDomin
          </Link>
        }
      />
    )
  }
  return (
    <div className="flex flex-col gap-4">
      {products.data.items.map((p) => {
        const warnings = warningTexts(p.latest?.warnings ?? [])
        const regular = p.latest?.currency && p.latest.price && p.latest.salePrice && p.latest.price !== p.latest.salePrice ? formatPrice({ amount: p.latest.price, currency: p.latest.currency }) : undefined
        return (
          <InfoCard
            key={p.id}
            title={p.name}
            description={p.latest ? `Según la lectura del ${formatDay(p.latest.day)}.` : "Todavía no hay ninguna lectura de este producto."}
            items={[
              { label: "Precio", value: paidText(p.latest) },
              ...(regular ? [{ label: "Precio sin rebaja", value: regular }] : []),
              { label: "Existencias", value: stockText(p.latest) },
              { label: "En la tienda", value: PRESENCE[p.presence] },
            ]}
          >
            {warnings.length > 0 && (
              <ul aria-label="Avisos" className="list-disc pl-4 text-sm text-muted-foreground">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            <StoreEvolution id={p.id} />
          </InfoCard>
        )
      })}
    </div>
  )
}

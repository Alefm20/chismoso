"use client"
// Ficha de un producto: sus datos, los de su marca y modelo, y el hueco «Mercado».
import { useState } from "react"
import { useParams } from "next/navigation"
import { ArchiveIcon, ArchiveRestoreIcon, PencilIcon } from "lucide-react"
import { toast } from "sonner"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { BackLink, DetailScreen, InfoCard } from "@/components/ds/screens/detail-screen"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ProductStore } from "@/components/app/store/product-store"
import { useApiQuery } from "@/hooks/use-api-query"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { Market, Product, ProductModel } from "@/lib/api/catalog-types"
import { formatDay } from "@/lib/fx/rates"
import { archiveProduct, getProduct, updateProduct } from "@/server-actions/products"
import { ProductDialog } from "./product-forms"
import { ProductMarket } from "./product-market"
import { attributeFields, attributeText, CATALOG_PERMISSION, formatQty, measure, stockLabel, storeMark } from "./products-utils"

const BACK = { href: "/products", label: "Productos" }

function Actions({ product, onChange }: { product: Product; onChange: () => Promise<void> }) {
  const [recovering, setRecovering] = useState(false)

  async function recover() {
    setRecovering(true)
    try {
      unwrapAction(await updateProduct(product.id, { archived: false }))
      toast.success("Producto recuperado")
      await onChange()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setRecovering(false)
    }
  }

  if (product.archivedAt) {
    return (
      <Can permission={CATALOG_PERMISSION.product.archive}>
        <Button variant="outline" disabled={recovering} onClick={() => void recover()}>
          <ArchiveRestoreIcon aria-hidden />
          {recovering ? "Recuperando…" : "Recuperar"}
        </Button>
      </Can>
    )
  }
  return (
    <>
      <Can permission={CATALOG_PERMISSION.product.update}>
        <ProductDialog
          product={product}
          onSaved={onChange}
          trigger={
            <Button variant="outline">
              <PencilIcon aria-hidden />
              Editar
            </Button>
          }
        />
      </Can>
      <Can permission={CATALOG_PERMISSION.product.archive}>
        <FormDialog
          title={`¿Archivar ${product.name}?`}
          description="Dejará de salir en la lista y en las búsquedas, y su SKU seguirá ocupado. No se borra: puedes recuperarlo desde esta ficha, o creando un producto con el mismo SKU, que te traerá aquí."
          submitLabel="Archivar"
          successMessage="Producto archivado"
          destructive
          trigger={
            <Button variant="outline">
              <ArchiveIcon aria-hidden />
              Archivar
            </Button>
          }
          onSubmit={async () => {
            unwrapAction(await archiveProduct(product.id))
            await onChange()
          }}
        />
      </Can>
    </>
  )
}

function Data({ product, model, market }: { product: Product; model: ProductModel | null; market: Market | null }) {
  const fields = attributeFields(market?.attributeSchema)
  const { store } = product
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <InfoCard
        title="Producto"
        items={[
          { label: "SKU", value: product.sku },
          { label: "Existencias", value: `${stockLabel(product)}${store?.day ? `, según TioDomin el ${formatDay(store.day)}` : ""}` },
          // Aparte: es lo que escribió una persona, y la tienda no lo cambia.
          ...(store && Number(product.stockOnHand) !== 0 ? [{ label: "Existencias escritas a mano", value: formatQty(product.stockOnHand) }] : []),
          ...(store ? [{ label: "Origen", value: <Badge variant="secondary">{storeMark(store)}</Badge> }] : []),
          { label: "Estado", value: <Badge variant={product.archivedAt ? "outline" : "secondary"}>{product.archivedAt ? "Archivado" : "En la lista"}</Badge> },
        ]}
      />
      {model ? (
        <InfoCard
          title="Marca y modelo"
          description={model.archivedAt ? "Está archivada: este producto la conserva, pero no se puede elegir para otros." : undefined}
          items={[
            { label: "Marca", value: model.brand },
            { label: "Modelo", value: model.model },
            { label: "Tipo de producto", value: model.market.name },
            { label: "Categoría", value: model.category.name },
            { label: "Medida para comparar", value: measure(model.comparableQty, model.comparableUnit) },
            { label: "Otros nombres", value: model.aliases.join(", ") || undefined },
            ...fields.map((f) => ({ label: f.label, value: attributeText(model.attributes[f.key]) })),
          ]}
        />
      ) : (
        <InfoCard title="Marca y modelo" description="Sin indicar. Edita el producto y elígela para poder compararlo con el mercado." />
      )}
    </div>
  )
}

export function ProductDetail() {
  const { id } = useParams<{ id: string }>()
  const { can } = usePermissions()
  const query = useApiQuery(async () => unwrapAction(await getProduct(id)), [id])
  if (query.status === 403) return <NoPermission />
  if (query.error || !query.data) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink {...BACK} />
        {query.error ? <ErrorState title="No se pudo abrir el producto" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} /> : <LoadingState rows={5} label="Cargando el producto" />}
      </div>
    )
  }
  const { product, model, market } = query.data
  return (
    <DetailScreen
      backHref={BACK.href}
      backLabel={BACK.label}
      title={product.name}
      actions={<Actions product={product} onChange={query.reload} />}
      tabs={[
        { id: "data", label: "Datos", content: <Data product={product} model={model} market={market} /> },
        ...(can("ofertas.ver") ? [{ id: "market", label: "Mercado", content: <ProductMarket product={product} model={model} /> }] : []),
        ...(can("tienda.ver") ? [{ id: "store", label: "En TioDomin", content: <ProductStore productId={product.id} /> }] : []),
      ]}
    />
  )
}

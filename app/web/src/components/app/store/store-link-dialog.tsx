"use client"
// Unir a mano un producto de TioDomin con uno del catálogo, y separarlo. Lo que se sugiere solo se
// propone: lo confirma la persona.
import { useState, type ReactElement } from "react"
import { ProductPicker, type ProductOption } from "@/components/ds/forms/product-picker"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { unwrapAction } from "@/lib/api/api-errors"
import type { StoreProduct } from "@/lib/api/store-types"
import { listProducts } from "@/server-actions/products"
import { linkStoreProduct, unlinkStoreProduct } from "@/server-actions/store"

const PICKER_SIZE = 20
type Props = { product: StoreProduct; trigger: ReactElement; onSaved: () => void | Promise<void> }

const optionOf = (p: { id: string; sku: string; name: string }): ProductOption => ({ id: p.id, name: p.name, detail: `SKU ${p.sku}` })
const initial = ({ product, suggestion }: StoreProduct) => (product && !product.archived ? optionOf(product) : suggestion ? optionOf(suggestion) : null)

export function StoreLinkDialog({ product: p, trigger, onSaved }: Props) {
  const [chosen, setChosen] = useState(() => initial(p))
  const suggested = p.suggestion && chosen?.id === p.suggestion.id ? p.suggestion : null
  return (
    <FormDialog
      title={p.product ? "Cambiar la unión" : "Unir con tu catálogo"}
      description={`Elige cuál de tus productos es «${p.name}»${p.sku ? ` (SKU ${p.sku} en TioDomin)` : ""}. En TioDomin no cambia nada.`}
      submitLabel="Unir"
      successMessage="Productos unidos"
      trigger={trigger}
      onOpenChange={() => setChosen(initial(p))}
      validate={() => (chosen ? {} : { productId: "Elige un producto" }) as Record<string, string>}
      onSubmit={async () => {
        unwrapAction(await linkStoreProduct(p.id, chosen!.id))
        await onSaved()
      }}
    >
      {(errors) => (
        <ProductPicker
          id="store-link-product"
          label="Tu producto"
          value={chosen}
          onChange={setChosen}
          clearLabel={null}
          emptyMessage="No hay ningún producto así en tu catálogo."
          error={errors.productId}
          hint={suggested ? (suggested.reason === "SKU" ? "Sugerido porque tiene el mismo SKU. Compruébalo antes de unir." : "Sugerido porque el nombre se parece. Compruébalo antes de unir.") : undefined}
          search={async (q) => unwrapAction(await listProducts({ page: 1, pageSize: PICKER_SIZE, ...(q && { q }) })).items.map(optionOf)}
        />
      )}
    </FormDialog>
  )
}

export function StoreUnlinkDialog({ product: p, trigger, onSaved }: Props) {
  return (
    <FormDialog
      title={`¿Separar «${p.name}»?`}
      description="Dejará de estar unido a tu producto, y la lectura diaria no lo volverá a unir ni a crear sola. Lo leído se conserva."
      submitLabel="Separar"
      successMessage="Productos separados"
      destructive
      trigger={trigger}
      onSubmit={async () => {
        unwrapAction(await unlinkStoreProduct(p.id))
        await onSaved()
      }}
    />
  )
}

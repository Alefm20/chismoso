"use client"
// Elegir a mano la marca y modelo de una oferta, cuando ninguna sugerencia sirve o hay que cambiarla.
import { useState } from "react"
import type { ProductOption } from "@/components/ds/forms/product-picker"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { Button } from "@/components/ui/button"
import { ModelPicker } from "../products/product-forms"
import { CATALOG_PERMISSION } from "../products/products-utils"

export function MatchPicker({ replacing, disabled, onChoose }: { /** La oferta ya tiene otra. */ replacing: boolean; disabled: boolean; onChoose: (model: ProductOption) => void }) {
  const { can } = usePermissions()
  const [model, setModel] = useState<ProductOption | null>(null)
  if (!can("catalogo.ver")) return <p className="text-sm text-muted-foreground">Para elegir a mano necesitas permiso para ver el catálogo.</p>
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <ModelPicker
        id="match-model"
        label={replacing ? "Cambiar a otra marca y modelo" : "Elegir a mano la marca y modelo"}
        placeholder="Buscar marca y modelo"
        emptyMessage={can(CATALOG_PERMISSION.model.create) ? "No hay ninguna así. Créala en Productos › Marcas y modelos." : "No hay ninguna marca y modelo así."}
        value={model}
        onChange={setModel}
        disabled={disabled}
        className="min-w-0 flex-1"
      />
      <Button variant="outline" className="h-9" disabled={!model || disabled} onClick={() => model && onChoose(model)}>
        {replacing ? "Cambiar a esta" : "Emparejar con esta"}
      </Button>
    </div>
  )
}

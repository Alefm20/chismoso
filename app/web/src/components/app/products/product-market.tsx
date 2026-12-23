"use client"
// Hueco de la pestaña «Mercado» de la ficha. S6-C cambia lo de dentro por las ofertas y la
// evolución del precio; hasta entonces no se enseña ningún dato.
import { ChartLineIcon } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import type { Product, ProductModel } from "@/lib/api/catalog-types"

export type ProductMarketProps = {
  product: Product
  /** Su marca y modelo, con el que se emparejan las ofertas; null si no tiene. */
  model: ProductModel | null
}

/** Solo se pinta con `ofertas.ver`, y al abrir la pestaña. */
export function ProductMarket({ model }: ProductMarketProps) {
  return model ? (
    <EmptyState icon={<ChartLineIcon />} title="Todavía no hay precios del mercado" description="Aquí verás a cuánto lo venden los demás." />
  ) : (
    <EmptyState icon={<ChartLineIcon />} title="Falta su marca y modelo" description="Edita el producto y elígela: sin ella no se puede comparar con el mercado." />
  )
}

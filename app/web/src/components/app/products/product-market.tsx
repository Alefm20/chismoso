"use client"
// Pestaña «Mercado» de la ficha: lo que ofrecen los demás por la marca y modelo del producto.
import { ChartLineIcon } from "lucide-react"
import { ProductMarketPanel } from "@/components/app/market/product-market-panel"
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
    <ProductMarketPanel masterId={model.id} />
  ) : (
    <EmptyState icon={<ChartLineIcon />} title="Falta su marca y modelo" description="Edita el producto y elígela: sin ella no se puede comparar con el mercado." />
  )
}

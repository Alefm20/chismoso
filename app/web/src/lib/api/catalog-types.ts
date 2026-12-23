import type { paths } from "./schema"

type Json<P extends keyof paths> = paths[P] extends { get: { responses: { 200: { content: { "application/json": infer R } } } } } ? R : never
type Query<P extends "/products" | "/master-products"> = NonNullable<paths[P]["get"]["parameters"]["query"]>

/** «Tipo de producto» en pantalla: energía, tóners… con los datos que se piden de cada uno. */
export type Market = Json<"/markets">[number]
export type Category = Json<"/categories">[number]
export type ProductsPage = Json<"/products">
export type Product = ProductsPage["items"][number]
export type ProductsQuery = Query<"/products">
/** Producto maestro de la API; en pantalla, «marca y modelo». */
export type ProductModel = Json<"/master-products">["items"][number]
export type ModelsQuery = Query<"/master-products">
export type ProductInput = { sku: string; name: string; stockOnHand: string; masterProductId: string | null }
export type ModelInput = { categoryId: string; brand: string; model: string; aliases: string[]; attributes: Record<string, unknown> }
export type ImportPreview = paths["/products/import/preview"]["post"]["responses"][201]["content"]["application/json"]
export type ImportPreviewRow = ImportPreview["rows"][number]
export type ImportResult = paths["/products/import/commit"]["post"]["responses"][201]["content"]["application/json"]

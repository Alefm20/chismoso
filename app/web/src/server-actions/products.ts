"use server"
// Productos, marcas y modelos, categorías y tipos de producto. La API comprueba la sesión, el
// permiso y los datos. El Excel sube por app/api/products/import: aquí no cabe.

import { ApiError } from "@/lib/api/api-errors"
import type { ModelInput, ModelsQuery, ProductInput, ProductsQuery } from "@/lib/api/catalog-types"
import { getApi, unwrap } from "@/lib/api/client"
import { attempt } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const

/** Con un 404, `text` en vez del de la API: ella no sabe qué estaba haciendo la persona. */
async function orNotFound<T>(text: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) throw new ApiError(404, text, null, err.code)
    throw err
  }
}
const PRODUCT_GONE = "Este producto no existe, o alguien lo ha archivado. Recarga la página."
const MODEL_GONE = "Esta marca y modelo ya no existe. Recarga la página."
const CATEGORY_GONE = "Esta categoría no existe, o alguien la ha archivado. Recarga la página."

// ---------- Tipos de producto y categorías ----------
/** Lo que necesitan los filtros y los formularios: los tipos de producto y sus categorías. */
export async function getCatalogSetup() {
  return attempt(async () => {
    const api = await getApi()
    const [markets, categories] = await Promise.all([api.GET("/markets"), api.GET("/categories")])
    return { markets: unwrap(markets), categories: unwrap(categories) }
  })
}

export async function updateMarket(key: string, body: { name?: string; comparableUnit?: string }) {
  const { name, comparableUnit } = body ?? {}
  return attempt(async () => unwrap(await (await getApi()).PATCH("/markets/{key}", { params: { path: { key } }, body: { name, comparableUnit } })))
}

export async function createCategory(input: { marketKey: string; parentId: string | null; name: string }) {
  const { marketKey, parentId, name } = input ?? {}
  return attempt(async () => unwrap(await (await getApi()).POST("/categories", { body: { marketKey, parentId, name } })))
}

export async function renameCategory(id: string, name: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(CATEGORY_GONE, async () => unwrap(await (await getApi()).PATCH("/categories/{id}", { params: { path: { id } }, body: { name } }))))
}

export async function archiveCategory(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(CATEGORY_GONE, async () => unwrap(await (await getApi()).DELETE("/categories/{id}", { params: { path: { id } } }))))
}

// ---------- Marcas y modelos ----------
export async function listModels(query: ModelsQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/master-products", { params: { query } })))
}

export async function createModel(body: ModelInput) {
  return attempt(async () => unwrap(await (await getApi()).POST("/master-products", { body })))
}

/** Cambia, archiva (`archived: true`) o recupera (`archived: false`). */
export async function updateModel(id: string, body: Partial<ModelInput> & { archived?: boolean }) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(MODEL_GONE, async () => unwrap(await (await getApi()).PATCH("/master-products/{id}", { params: { path: { id } }, body }))))
}

// ---------- Productos ----------
export async function listProducts(query: ProductsQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/products", { params: { query } })))
}

/** El producto con los datos de su marca y modelo y los campos de su tipo. */
export async function getProduct(id: string) {
  if (!isUuid(id)) return { ...invalid, error: "Este producto no existe. Comprueba la dirección." }
  return attempt(() =>
    orNotFound("Este producto no existe. Comprueba la dirección.", async () => {
      const api = await getApi()
      const product = unwrap(await api.GET("/products/{id}", { params: { path: { id } } }))
      if (!product.master) return { product, model: null, market: null }
      const [model, market] = await Promise.all([
        api.GET("/master-products/{id}", { params: { path: { id: product.master.id } } }),
        api.GET("/markets/{key}", { params: { path: { key: product.master.marketKey } } }),
      ])
      return { product, model: unwrap(model), market: unwrap(market) }
    }),
  )
}

export async function createProduct(body: ProductInput) {
  return attempt(async () => unwrap(await (await getApi()).POST("/products", { body })))
}

/** Cambia, o recupera uno archivado (`archived: false`). */
export async function updateProduct(id: string, body: Partial<ProductInput> & { archived?: false }) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(PRODUCT_GONE, async () => unwrap(await (await getApi()).PATCH("/products/{id}", { params: { path: { id } }, body }))))
}

export async function archiveProduct(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(PRODUCT_GONE, async () => unwrap(await (await getApi()).DELETE("/products/{id}", { params: { path: { id } } }))))
}

/** Paso 2 de la importación: crea todas las filas nuevas de la vista previa, o ninguna. */
export async function commitImport(previewId: string, applyMatches: boolean) {
  if (!isUuid(previewId)) return invalid
  return attempt(() =>
    // También pasa si se importó y la respuesta no llegó: no se puede decir que no se guardó nada.
    orNotFound("Esta vista previa ya no vale: dura 30 minutos y solo se usa una vez. Vuelve a subir el archivo y verás qué productos ya están.", async () =>
      unwrap(await (await getApi()).POST("/products/import/commit", { body: { previewId, applyMatches } })),
    ),
  )
}

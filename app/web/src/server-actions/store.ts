"use server"
// Conexión con TioDomin: solo lectura de la tienda. Lo único que se cambia es nuestro: con qué
// producto del catálogo va unido cada uno, o que se cree en él. La cuenta de la tienda vive en el servidor de la API.

import { getApi, unwrap } from "@/lib/api/client"
import type { StoreProductsQuery } from "@/lib/api/store-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const GONE = "Este producto de TioDomin ya no está. Recarga la página."

export async function getStoreStatus() {
  return attempt(async () => unwrap(await (await getApi()).GET("/store/status")))
}

/** Deja pedida una lectura: la hace el servidor, normalmente en un minuto. */
export async function requestStoreSync() {
  return attempt(async () => unwrap(await (await getApi()).POST("/store/sync")))
}

export async function listStoreProducts(query: StoreProductsQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/store/products", { params: { query } })))
}

export async function getStoreHistory(id: string, days: number) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(GONE, async () => unwrap(await (await getApi()).GET("/store/products/{id}/history", { params: { path: { id }, query: { days } } }))))
}

export async function linkStoreProduct(id: string, productId: string) {
  if (!isUuid(id) || !isUuid(productId)) return invalid
  return attempt(() =>
    orNotFound("El producto que has elegido, o el de TioDomin, ya no está. Recarga la página.", async () =>
      unwrap(await (await getApi()).PUT("/store/products/{id}/link", { params: { path: { id } }, body: { productId } })),
    ),
  )
}

/** «Es otro»: lo crea en Productos y lo une. */
export async function createFromStore(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(GONE, async () => unwrap(await (await getApi()).POST("/store/products/{id}/product", { params: { path: { id } } }))))
}

export async function unlinkStoreProduct(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(GONE, async () => unwrap(await (await getApi()).DELETE("/store/products/{id}/link", { params: { path: { id } } }))))
}

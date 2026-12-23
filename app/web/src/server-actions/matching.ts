"use server"
// Emparejar ofertas con nuestras marcas y modelos y confirmar la carga de un Excel de precios.
// Decide siempre una persona, de una en una. La API comprueba la sesión, el permiso y los datos.

import { getApi, unwrap } from "@/lib/api/client"
import type { MatchQueueQuery } from "@/lib/api/matching-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const SUGGESTION_GONE = "Esta sugerencia ya no existe: la oferta o el producto han cambiado."

/** Ofertas sin producto. Con `offer`, solo esa. */
export async function getMatchQueue(query: MatchQueueQuery) {
  if (query?.offer !== undefined && !isUuid(query.offer)) return { ...invalid, error: "Esta oferta no existe. Comprueba la dirección." }
  return attempt(async () => unwrap(await (await getApi()).GET("/matches/queue", { params: { query } })))
}

/** Vuelve a buscar parecidos para todas las ofertas sin producto. No confirma ninguno. */
export async function refreshSuggestions() {
  return attempt(async () => unwrap(await (await getApi()).POST("/matches/suggest")))
}

export async function confirmMatch(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(SUGGESTION_GONE, async () => unwrap(await (await getApi()).POST("/matches/{id}/confirm", { params: { path: { id } } }))))
}

export async function rejectMatch(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(SUGGESTION_GONE, async () => unwrap(await (await getApi()).POST("/matches/{id}/reject", { params: { path: { id } } }))))
}

/** Marca y modelo elegida a mano. `replace`: la oferta ya tenía otra y se cambia. */
export async function chooseMatch(offerId: string, masterProductId: string, replace: boolean) {
  if (!isUuid(offerId) || !isUuid(masterProductId)) return invalid
  return attempt(() =>
    orNotFound("Esta oferta no existe, o alguien la ha archivado.", async () =>
      unwrap(await (await getApi()).POST("/offers/{id}/match", { params: { path: { id: offerId } }, body: { masterProductId, replace: replace === true } })),
    ),
  )
}

/** Paso 2 de la importación: carga lo que enseñó la vista previa. */
export async function commitMarketImport(previewId: string, createCompetitors: boolean) {
  if (!isUuid(previewId)) return invalid
  return attempt(() =>
    orNotFound("Esta vista previa ya no vale: dura 30 minutos. Vuelve a subir el archivo: lo que ya esté cargado saldrá como «Ya estaba».", async () =>
      unwrap(await (await getApi()).POST("/offers/import/commit", { body: { previewId, createCompetitors: createCompetitors === true } })),
    ),
  )
}

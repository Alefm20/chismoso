"use server"
// Estudio de mercado: solo lectura. La API comprueba la sesión, el permiso y los datos.

import { getApi, unwrap } from "@/lib/api/client"
import type { MostOfferedQuery, ReportsQuery, ShareQuery, StudyOverviewQuery, TrendsQuery } from "@/lib/api/study-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const FILTER_GONE = "Ese tipo de producto o esa categoría ya no existe, o no van juntos. Limpia los filtros."

export async function getStudyOverview(query: StudyOverviewQuery) {
  return attempt(() => orNotFound(FILTER_GONE, async () => unwrap(await (await getApi()).GET("/study/overview", { params: { query } }))))
}

export async function getMostOffered(query: MostOfferedQuery) {
  return attempt(() => orNotFound(FILTER_GONE, async () => unwrap(await (await getApi()).GET("/study/most-offered", { params: { query } }))))
}

export async function getStudyTrends(query: TrendsQuery) {
  return attempt(() => orNotFound(FILTER_GONE, async () => unwrap(await (await getApi()).GET("/study/trends", { params: { query } }))))
}

export async function getStudyShare(query: ShareQuery) {
  return attempt(() => orNotFound(FILTER_GONE, async () => unwrap(await (await getApi()).GET("/study/share", { params: { query } }))))
}

/** `productId`: el id de la marca y modelo, no el del producto de la tienda. */
export async function getStudyPosition(productId: string) {
  if (!isUuid(productId)) return invalid
  return attempt(() => orNotFound("Esta marca y modelo ya no existe. Elige otra.", async () => unwrap(await (await getApi()).GET("/study/position/{productId}", { params: { path: { productId } } }))))
}

export async function listStudyReports(query: ReportsQuery) {
  return attempt(() => orNotFound(FILTER_GONE, async () => unwrap(await (await getApi()).GET("/study/reports", { params: { query } }))))
}

export async function getStudyReport(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound("Este informe no existe, o alguien lo ha archivado. Recarga la página.", async () => unwrap(await (await getApi()).GET("/study/reports/{id}", { params: { path: { id } } }))))
}

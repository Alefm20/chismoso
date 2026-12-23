"use server"
// Recogida de precios: los canales que se leen solos y sus lecturas. La API comprueba la sesión,
// el permiso y si el canal se puede leer.

import { getApi, unwrap } from "@/lib/api/client"
import type { ChannelChanges, RunsQuery } from "@/lib/api/collection-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const NOT_A_CHANNEL = "Este canal no existe. Comprueba la dirección."
const CHANNEL_GONE = "Este canal ya no existe. Recarga la página."

/** Los que están en uso o, con `archived`, solo los archivados. */
export async function listCollectionChannels(archived = false) {
  return attempt(async () => unwrap(await (await getApi()).GET("/channels", { params: { query: archived ? { archived: "true" } : {} } })))
}

export async function getCollectionChannel(id: string) {
  if (!isUuid(id)) return { ...invalid, error: NOT_A_CHANNEL }
  return attempt(() => orNotFound(NOT_A_CHANNEL, async () => unwrap(await (await getApi()).GET("/channels/{id}", { params: { path: { id } } }))))
}

/** Pausar, reanudar, cambiar la hora o recuperar uno archivado (`archived: false`). */
export async function updateCollectionChannel(id: string, body: ChannelChanges) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(CHANNEL_GONE, async () => unwrap(await (await getApi()).PATCH("/channels/{id}", { params: { path: { id } }, body }))))
}

/** Deja de leerse; si se está leyendo, la lectura se cancela. */
export async function archiveCollectionChannel(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(CHANNEL_GONE, async () => unwrap(await (await getApi()).DELETE("/channels/{id}", { params: { path: { id } } }))))
}

/** El lector con navegador (Maxun): conectado, sin configurar o caído. */
export async function getBrowserReaderStatus() {
  return attempt(async () => unwrap(await (await getApi()).GET("/collection/browser-status")))
}

export async function listRuns(query: RunsQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/runs", { params: { query } })))
}

/** Deja pedida una lectura: la empieza el servidor, normalmente en un minuto. */
export async function requestRun(channelId: string) {
  if (!isUuid(channelId)) return invalid
  return attempt(() => orNotFound(CHANNEL_GONE, async () => unwrap(await (await getApi()).POST("/channels/{id}/runs", { params: { path: { id: channelId } } }))))
}

export async function cancelRun(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound("Esta lectura ya no existe. Recarga la página.", async () => unwrap(await (await getApi()).POST("/runs/{id}/cancel", { params: { path: { id } } }))))
}

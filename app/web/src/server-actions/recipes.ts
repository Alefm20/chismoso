"use server"
// Leer sola la web de una competencia: comprobar la web, crear su canal, ver la muestra de cada
// versión y aprobarla. La API comprueba la sesión, el permiso y vuelve a mirar cada regla.

import { approvalBlocks } from "@/components/app/collection/recipe-utils"
import { webAddress } from "@/components/ds/market/source-link"
import { ApiError, CODE_TEXT } from "@/lib/api/api-errors"
import { getApi, unwrap } from "@/lib/api/client"
import type { ReadingChannelInput, WebCheck } from "@/lib/api/recipe-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const VERSION_GONE = "Esta versión ya no existe. Recarga la página."
const CHANNEL_GONE = "Esta lectura ya no existe. Recarga la página."
const byId = (id: string) => ({ params: { path: { id } } })

// ---------- La web ----------
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "")

/** ¿Se puede leer esta web? Abre una página: se llama una vez por dirección. Un bloqueo se dice y no se rodea. */
export async function checkWeb(url: string) {
  if (typeof url !== "string" || !webAddress(url)) return { ...invalid, error: CODE_TEXT.BAD_URL, code: "BAD_URL" }
  return attempt<WebCheck>(async () => {
    const host = hostOf(url)
    const api = await getApi()
    const listed = await api.GET("/channels")
    // Sin canales.ver no se puede adelantar el aviso: lo dará la API al crearlo.
    const channels = listed.response.status === 403 ? [] : unwrap(listed)
    const same = channels.find((c) => c.baseUrl && webAddress(c.baseUrl) && hostOf(c.baseUrl) === host)
    if (same) throw new ApiError(409, `Esta web ya está puesta, como «${same.name}». Ábrela desde su competencia.`, null, "CHANNEL_EXISTS")
    const { page } = unwrap(await api.POST("/pages/read", { body: { url } }))
    return { host, title: page.title, hasPrices: page.jsonLd.products > 0 || page.grids.some((g) => g.hasPrice) }
  })
}

/** El canal nace sin leerse: hace falta que una persona apruebe una receta. */
export async function createReadingChannel({ url, name, competitorId, dailyHour }: ReadingChannelInput) {
  return attempt(async () => unwrap(await (await getApi()).POST("/channels/web", { body: { url, name, competitorId, dailyHour, type: "COMPETIDOR" } })))
}

// ---------- Las versiones ----------
/** El canal y todas sus versiones con su última prueba, la más nueva primero. */
export async function getReading(channelId: string) {
  if (!isUuid(channelId)) return invalid
  return attempt(() =>
    orNotFound(CHANNEL_GONE, async () => {
      const api = await getApi()
      const [channel, versions] = await Promise.all([api.GET("/channels/{id}", byId(channelId)), api.GET("/channels/{id}/strategies", byId(channelId))])
      return { channel: unwrap(channel), versions: unwrap(versions) }
    }),
  )
}

/** La receta de una versión, también sin aprobar. */
export async function getVersionRecipe(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(VERSION_GONE, async () => ({ json: unwrap(await (await getApi()).GET("/strategies/{id}", byId(id))).json })))
}

/** Pide la prueba; la hace el trabajador y se ve al volver a pedir getReading. */
export async function testVersion(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(VERSION_GONE, async () => unwrap(await (await getApi()).POST("/strategies/{id}/test", byId(id)))))
}

/** `testId`: la prueba que la persona está viendo. Si ya hay otra, no se aprueba sin mirarla. */
export async function approveVersion(id: string, testId: string, dailyHour: number) {
  if (!isUuid(id) || !isUuid(testId) || !Number.isInteger(dailyHour) || dailyHour < 0 || dailyHour > 23) return invalid
  return attempt(() =>
    orNotFound(VERSION_GONE, async () => {
      const api = await getApi()
      const now = unwrap(await api.GET("/strategies/{id}", byId(id)))
      if (now.lastTest?.id !== testId || now.testing) throw new ApiError(409, "La muestra ha cambiado mientras la mirabas. Revisa la nueva antes de aprobar.", null, "SAMPLE_CHANGED")
      const [block] = approvalBlocks(now.lastTest)
      if (block) throw new ApiError(409, block, null, "SAMPLE_INCOMPLETE")
      return unwrap(await api.POST("/strategies/{id}/approve", { ...byId(id), body: { dailyHour } }))
    }),
  )
}

/** Volver a una versión que ya se aprobó antes. */
export async function restoreVersion(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(VERSION_GONE, async () => unwrap(await (await getApi()).POST("/strategies/{id}/restore", byId(id)))))
}

"use server"
// Leer sola la web de una competencia: comprobar la web, crear su canal, ver la muestra de cada
// versión y aprobarla. La API comprueba la sesión, el permiso y vuelve a mirar cada regla.
// Rutas de S8-A: van con apiFetch hasta que estén en el contrato generado (lib/api/recipe-types.ts).

import { approvalBlocks } from "@/components/app/collection/recipe-utils"
import { webAddress } from "@/components/ds/market/source-link"
import { ApiError, CODE_TEXT } from "@/lib/api/api-errors"
import { apiFetch } from "@/lib/api/client"
import type { PageRead, ReadingChannel, ReadingChannelInput, RecipeVersion, WebCheck } from "@/lib/api/recipe-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const VERSION_GONE = "Esta versión ya no existe. Recarga la página."
const CHANNEL_GONE = "Esta lectura ya no existe. Recarga la página."
const post = <T,>(path: string, body?: unknown) => apiFetch<T>(path, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

// ---------- La web ----------
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "")

/** ¿Se puede leer esta web? Abre una página: se llama una vez por dirección. Un bloqueo se dice y no se rodea. */
export async function checkWeb(url: string) {
  if (typeof url !== "string" || !webAddress(url)) return { ...invalid, error: CODE_TEXT.BAD_URL, code: "BAD_URL" }
  return attempt<WebCheck>(async () => {
    const host = hostOf(url)
    const channels = await apiFetch<ReadingChannel[]>("/channels").catch((err: unknown) => {
      // Sin canales.ver no se puede adelantar el aviso: lo dará la API al crearlo.
      if (err instanceof ApiError && err.status === 403) return []
      throw err
    })
    const same = channels.find((c) => webAddress(c.baseUrl) && hostOf(c.baseUrl) === host)
    if (same) throw new ApiError(409, `Esta web ya está puesta, como «${same.name}». Ábrela desde su competencia.`, null, "CHANNEL_EXISTS")
    const { page } = await post<PageRead>("/pages/read", { url })
    return { host, title: page.title, hasPrices: page.jsonLd.products > 0 || page.grids.some((g) => g.hasPrice) }
  })
}

/** El canal nace sin leerse: hace falta que una persona apruebe una receta. */
export async function createReadingChannel({ url, name, competitorId, dailyHour }: ReadingChannelInput) {
  return attempt(() => post<ReadingChannel>("/channels/web", { url, name, competitorId, dailyHour, type: "COMPETIDOR" }))
}

// ---------- Las versiones ----------
/** El canal y todas sus versiones con su última prueba, la más nueva primero. */
export async function getReading(channelId: string) {
  if (!isUuid(channelId)) return invalid
  return attempt(() =>
    orNotFound(CHANNEL_GONE, async () => {
      const [channel, versions] = await Promise.all([apiFetch<ReadingChannel>(`/channels/${channelId}`), apiFetch<RecipeVersion[]>(`/channels/${channelId}/strategies`)])
      return { channel, versions }
    }),
  )
}

/** Pide la prueba; la hace el trabajador y se ve al volver a pedir getReading. */
export async function testVersion(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(VERSION_GONE, () => post<RecipeVersion>(`/strategies/${id}/test`)))
}

/** `testId`: la prueba que la persona está viendo. Si ya hay otra, no se aprueba sin mirarla. */
export async function approveVersion(id: string, testId: string, dailyHour: number) {
  if (!isUuid(id) || !isUuid(testId) || !Number.isInteger(dailyHour) || dailyHour < 0 || dailyHour > 23) return invalid
  return attempt(() =>
    orNotFound(VERSION_GONE, async () => {
      const now = await apiFetch<RecipeVersion>(`/strategies/${id}`)
      if (now.lastTest?.id !== testId || now.testing) throw new ApiError(409, "La muestra ha cambiado mientras la mirabas. Revisa la nueva antes de aprobar.", null, "SAMPLE_CHANGED")
      const [block] = approvalBlocks(now.lastTest)
      if (block) throw new ApiError(409, block, null, "SAMPLE_INCOMPLETE")
      return post<RecipeVersion>(`/strategies/${id}/approve`, { dailyHour })
    }),
  )
}

/** Volver a una versión que ya se aprobó antes. */
export async function restoreVersion(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(VERSION_GONE, () => post<RecipeVersion>(`/strategies/${id}/restore`)))
}

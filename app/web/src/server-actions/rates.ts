"use server"
// Tasas de cambio. La API comprueba la sesión, el permiso y los datos. La importación va por
// app/api/rates/import: las server actions no admiten archivos de más de 1 MB.

import type { ConvertQuery, RatesFilters } from "@/lib/api/fx-types"
import { getApi, unwrap } from "@/lib/api/client"
import type { RateUsage } from "@/lib/fx/rates"
import { attempt } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

/** Lo que necesitan todas las pantallas de tasas: las series, cuál usa cada fin y qué día es hoy en la empresa. */
export async function getRatesSetup() {
  return attempt(async () => {
    const api = await getApi()
    const [series, usage, today] = await Promise.all([api.GET("/fx/series"), api.GET("/fx/usage"), api.GET("/fx/today")])
    return { series: unwrap(series), usage: unwrap(usage), today: unwrap(today).date }
  })
}

export async function listRates(filters: RatesFilters) {
  return attempt(async () => unwrap(await (await getApi()).GET("/fx/rates", { params: { query: filters } })))
}

export async function convertAmount(query: ConvertQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/fx/convert", { params: { query } })))
}

export async function createRate(input: { seriesKey: string; from: string; date: string; rate: string }) {
  // El destino no se elige: las tasas se cargan en CUP.
  const { seriesKey, from, date, rate } = input ?? {}
  return attempt(async () => unwrap(await (await getApi()).POST("/fx/rates", { body: { seriesKey, from, to: "CUP", date, rate } })))
}

export async function updateRate(id: string, rate: string) {
  if (!isUuid(id)) return { data: null, error: INVALID_PARAMS, status: 400 } as const
  return attempt(async () => unwrap(await (await getApi()).PATCH("/fx/rates/{id}", { params: { path: { id } }, body: { rate } })))
}

export async function setRateUsage(usage: RateUsage, seriesKey: string) {
  return attempt(async () => unwrap(await (await getApi()).PUT("/fx/usage/{usage}", { params: { path: { usage } }, body: { seriesKey } })))
}

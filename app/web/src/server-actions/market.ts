"use server"
// Competencias, sus contactos, canales y ofertas. La API comprueba la sesión, el permiso y los
// datos. Leer contactos o el vendedor de una oferta queda anotado en la auditoría cada vez.

import { getApi, unwrap } from "@/lib/api/client"
import type { CompetitorChanges, CompetitorInput, CompetitorsQuery, ContactInput, OfferChanges, OfferInput, OffersQuery } from "@/lib/api/market-types"
import { attempt, orNotFound } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const
const COMPETITOR_GONE = "Esta competencia no existe, o alguien la ha archivado. Recarga la página."
const CONTACT_GONE = "Este contacto ya no existe, o su competencia está archivada. Recarga la página."
const OFFER_GONE = "Esta oferta no existe, o alguien la ha archivado. Recarga la página."

// ---------- Competencias ----------
export async function listCompetitors(query: CompetitorsQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/competitors", { params: { query } })))
}

const OPTIONS_PAGE = 100
const OPTIONS_MAX_PAGES = 10

/** Lo que hay para filtrar: la API busca el texto exacto, así que se elige entre lo que existe. Mira hasta 1000 competencias. */
export async function competitorOptions() {
  return attempt(async () => {
    const api = await getApi()
    const read = async (page: number) => unwrap(await api.GET("/competitors", { params: { query: { page, pageSize: OPTIONS_PAGE } } }))
    const first = await read(1)
    const pages = Math.min(OPTIONS_MAX_PAGES, Math.ceil(first.total / OPTIONS_PAGE))
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => read(i + 2)))
    const all = [first, ...rest].flatMap((p) => p.items)
    const sorted = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b, "es"))
    return { provinces: sorted(all.flatMap((c) => c.province ?? [])), channels: sorted(all.flatMap((c) => c.channels)), brands: sorted(all.flatMap((c) => c.brands)) }
  })
}

export async function getCompetitor(id: string) {
  if (!isUuid(id)) return { ...invalid, error: "Esta competencia no existe. Comprueba la dirección." }
  return attempt(() => orNotFound("Esta competencia no existe. Comprueba la dirección.", async () => unwrap(await (await getApi()).GET("/competitors/{id}", { params: { path: { id } } }))))
}

export async function createCompetitor(body: CompetitorInput) {
  return attempt(async () => unwrap(await (await getApi()).POST("/competitors", { body })))
}

/** Cambia, o recupera una archivada (`archived: false`). */
export async function updateCompetitor(id: string, body: CompetitorChanges) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(COMPETITOR_GONE, async () => unwrap(await (await getApi()).PATCH("/competitors/{id}", { params: { path: { id } }, body }))))
}

export async function archiveCompetitor(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(COMPETITOR_GONE, async () => unwrap(await (await getApi()).DELETE("/competitors/{id}", { params: { path: { id } } }))))
}

// ---------- Contactos ----------
/** Descifra los contactos. Cada llamada queda en la auditoría: solo cuando la persona lo pide. */
export async function readContacts(competitorId: string) {
  if (!isUuid(competitorId)) return invalid
  return attempt(() => orNotFound(COMPETITOR_GONE, async () => unwrap(await (await getApi()).GET("/competitors/{id}/contacts", { params: { path: { id: competitorId } } }))))
}

export async function createContact(competitorId: string, body: ContactInput) {
  if (!isUuid(competitorId)) return invalid
  return attempt(() => orNotFound(COMPETITOR_GONE, async () => unwrap(await (await getApi()).POST("/competitors/{id}/contacts", { params: { path: { id: competitorId } }, body }))))
}

/** Solo lo que venga; null borra ese dato. */
export async function updateContact(competitorId: string, contactId: string, body: ContactInput) {
  if (!isUuid(competitorId) || !isUuid(contactId)) return invalid
  return attempt(() => orNotFound(CONTACT_GONE, async () => unwrap(await (await getApi()).PATCH("/competitors/{id}/contacts/{contactId}", { params: { path: { id: competitorId, contactId } }, body }))))
}

export async function archiveContact(competitorId: string, contactId: string) {
  if (!isUuid(competitorId) || !isUuid(contactId)) return invalid
  return attempt(() => orNotFound(CONTACT_GONE, async () => unwrap(await (await getApi()).DELETE("/competitors/{id}/contacts/{contactId}", { params: { path: { id: competitorId, contactId } } }))))
}

// ---------- Canales y ofertas ----------
export async function listChannels() {
  return attempt(async () => unwrap(await (await getApi()).GET("/channels")))
}

/** Un canal para lo que se anota a mano: no se lee solo. */
export async function createChannel(input: { name: string }) {
  const { name } = input ?? {}
  return attempt(async () => unwrap(await (await getApi()).POST("/channels", { body: { name, type: "MANUAL" } })))
}

export async function listOffers(query: OffersQuery) {
  return attempt(async () => unwrap(await (await getApi()).GET("/offers", { params: { query } })))
}

export async function getOffer(id: string) {
  if (!isUuid(id)) return { ...invalid, error: "Esta oferta no existe. Comprueba la dirección." }
  return attempt(() => orNotFound(OFFER_GONE, async () => unwrap(await (await getApi()).GET("/offers/{id}", { params: { path: { id } } }))))
}

export async function createOffer(body: OfferInput) {
  return attempt(async () => unwrap(await (await getApi()).POST("/offers", { body })))
}

/** Sale de las listas y las medianas; se recupera con `updateOffer(id, { archived: false })`. */
export async function archiveOffer(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(() => orNotFound(OFFER_GONE, async () => unwrap(await (await getApi()).DELETE("/offers/{id}", { params: { path: { id } } }))))
}

/** Un precio va siempre con su moneda: sin ella la API pondría la que tenga la oferta en ese momento. */
export async function updateOffer(id: string, body: OfferChanges) {
  if (!isUuid(id) || (body?.price !== undefined && !body.currency)) return invalid
  return attempt(() => orNotFound(OFFER_GONE, async () => unwrap(await (await getApi()).PATCH("/offers/{id}", { params: { path: { id } }, body }))))
}

/** Descifra el nombre y el teléfono de quien vende. Cada llamada queda en la auditoría. */
export async function readSeller(offerId: string) {
  if (!isUuid(offerId)) return invalid
  return attempt(() => orNotFound(OFFER_GONE, async () => unwrap(await (await getApi()).GET("/offers/{id}/seller", { params: { path: { id: offerId } } }))))
}

/** Lo que ofrecen los demás por una marca y modelo (su id, no el del producto). */
export async function getProductMarket(masterId: string) {
  if (!isUuid(masterId)) return invalid
  return attempt(() => orNotFound("Esta marca y modelo ya no existe. Recarga la página.", async () => unwrap(await (await getApi()).GET("/products/{masterId}/market", { params: { path: { masterId } } }))))
}

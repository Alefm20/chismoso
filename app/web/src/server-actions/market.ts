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

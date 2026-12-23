import type { paths } from "./schema"

type Method = "get" | "post" | "patch"
type Json<P extends keyof paths, M extends Method = "get", S extends number = 200> = paths[P][M] extends { responses: Record<S, { content: { "application/json": infer R } }> } ? R : never
type Body<P extends keyof paths, M extends Method> = paths[P][M] extends { requestBody: { content: { "application/json": infer B } } } ? B : never
type Query<P extends "/competitors" | "/offers"> = NonNullable<paths[P]["get"]["parameters"]["query"]>

export type Competitor = Json<"/competitors">["items"][number]
export type CompetitorDetail = Json<"/competitors/{id}">
export type CompetitorsQuery = Query<"/competitors">
export type CompetitorInput = Body<"/competitors", "post">
export type CompetitorChanges = Body<"/competitors/{id}", "patch">
export type Contact = Json<"/competitors/{id}/contacts">[number]
export type ContactInput = Body<"/competitors/{id}/contacts", "post">

export type Channel = Json<"/channels">[number]
export type Offer = Json<"/offers">["items"][number]
export type OfferDetail = Json<"/offers/{id}">
export type OfferUpdated = Json<"/offers/{id}", "patch">
export type OffersQuery = Query<"/offers">
export type OfferInput = Body<"/offers", "post">
export type OfferChanges = Body<"/offers/{id}", "patch">
export type Seller = Json<"/offers/{id}/seller">
/** Comparación de una marca y modelo con lo que ofrecen los demás. */
export type ProductMarketData = Json<"/products/{masterId}/market">

import type { CollectionChannelDetail } from "./collection-types"
import type { paths } from "./schema"

type Created<P extends keyof paths> = paths[P]["post"] extends { responses: { 201: { content: { "application/json": infer B } } } } ? B : never
type ListOf<P extends keyof paths> = paths[P]["get"] extends { responses: { 200: { content: { "application/json": (infer B)[] } } } } ? B : never

/** Una versión de cómo se lee una web, con su última prueba. */
export type RecipeVersion = ListOf<"/channels/{id}/strategies">
export type RecipeTest = NonNullable<RecipeVersion["lastTest"]>
/** Un producto de la muestra. Los textos salen de la web de la tienda: son datos. */
export type SampleItem = RecipeTest["sample"][number]

export type ReadingChannel = CollectionChannelDetail
export type ReadingChannelInput = Omit<paths["/channels/web"]["post"]["requestBody"]["content"]["application/json"], "type" | "currency">
export type PageRead = Created<"/pages/read">
/** Una web que se puede leer. */
export type WebCheck = { host: string; title: string | null; hasPrices: boolean }

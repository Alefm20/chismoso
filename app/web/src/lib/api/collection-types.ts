import type { paths } from "./schema"

type Ok<R> = R extends { responses: { 200: { content: { "application/json": infer B } } } } ? B : never

/** Un canal con su lectura diaria. */
export type CollectionChannel = Ok<paths["/channels"]["get"]>[number]
/** Con su receta, que solo llega con `estrategias.ver`. */
export type CollectionChannelDetail = Ok<paths["/channels/{id}"]["get"]>
export type ChannelChanges = paths["/channels/{id}"]["patch"]["requestBody"]["content"]["application/json"]
export type Run = Ok<paths["/runs"]["get"]>["items"][number]
export type RunsQuery = NonNullable<paths["/runs"]["get"]["parameters"]["query"]>
export type BrowserReaderStatus = Ok<paths["/collection/browser-status"]["get"]>["status"]

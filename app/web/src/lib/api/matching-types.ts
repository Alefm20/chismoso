import type { paths } from "./schema"

type Posted<P extends "/offers/import/preview" | "/offers/import/commit" | "/matches/suggest"> = paths[P]["post"]["responses"][201]["content"]["application/json"]

export type MatchQueue = paths["/matches/queue"]["get"]["responses"][200]["content"]["application/json"]
export type MatchQueueQuery = NonNullable<paths["/matches/queue"]["get"]["parameters"]["query"]>
export type QueueItem = MatchQueue["items"][number]
export type Suggestion = QueueItem["suggestions"][number]
export type MarketImportPreview = Posted<"/offers/import/preview">
export type MarketImportRow = MarketImportPreview["rows"][number]
export type MarketImportResult = Posted<"/offers/import/commit">

import type { paths } from "./schema"

type Ok<R> = R extends { responses: { 200: { content: { "application/json": infer B } } } } ? B : never

export type StoreStatus = Ok<paths["/store/status"]["get"]>
export type StoreRun = NonNullable<StoreStatus["lastRun"]>
/** Un producto de TioDomin, tal como se leyó. */
export type StoreProduct = Ok<paths["/store/products"]["get"]>["items"][number]
export type StoreProductsQuery = NonNullable<paths["/store/products"]["get"]["parameters"]["query"]>
export type StoreHistory = Ok<paths["/store/products/{id}/history"]["get"]>
/** Lo que se vio un día. */
export type StorePhoto = StoreHistory["photos"][number]

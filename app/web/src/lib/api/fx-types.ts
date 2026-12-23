import type { paths } from "./schema"

type Json<P extends keyof paths> = paths[P] extends { get: { responses: { 200: { content: { "application/json": infer R } } } } } ? R : never

export type RateSeries = Json<"/fx/series">[number]
export type RatesPage = Json<"/fx/rates">
export type Rate = RatesPage["items"][number]
export type RatesFilters = NonNullable<paths["/fx/rates"]["get"]["parameters"]["query"]>
export type RateUsageItem = Json<"/fx/usage">[number]
export type ConvertQuery = NonNullable<paths["/fx/convert"]["get"]["parameters"]["query"]>
export type Conversion = Json<"/fx/convert">
export type ImportInput = Required<paths["/fx/rates/import"]["post"]["requestBody"]["content"]["application/json"]>
export type ImportResult = paths["/fx/rates/import"]["post"]["responses"][201]["content"]["application/json"]
export type ImportRow = ImportResult["rows"][number]

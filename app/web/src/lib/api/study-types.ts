import type { paths } from "./schema"

type Path = Extract<keyof paths, `/study/${string}`>
type Json<P extends Path> = paths[P]["get"]["responses"][200]["content"]["application/json"]
type Query<P extends Path> = NonNullable<paths[P]["get"]["parameters"]["query"]>

/** Todo lo del estudio son precios anunciados. Con menos de `minOffers` ofertas, las cifras van a null. */
export type StudyOverview = Json<"/study/overview">
export type StudyOverviewQuery = Query<"/study/overview">
export type MostOffered = Json<"/study/most-offered">
export type MostOfferedQuery = Query<"/study/most-offered">
export type Trends = Json<"/study/trends">
export type TrendsQuery = Query<"/study/trends">
export type Share = Json<"/study/share">
export type ShareQuery = Query<"/study/share">
export type StudyPosition = Json<"/study/position/{productId}">
export type ReportsPage = Json<"/study/reports">
export type ReportsQuery = Query<"/study/reports">
export type StudyReport = Json<"/study/reports/{id}">

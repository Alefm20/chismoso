import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { MostOffered, ReportsPage, Share, StudyOverview, StudyPosition, StudyReport, Trends } from "@/lib/api/study-types"
import { changeText, positionScale, shareRest, trendPoints } from "./study-utils"

const actions = vi.hoisted(() => Object.fromEntries(["getStudyOverview", "getMostOffered", "getStudyTrends", "getStudyShare", "getStudyPosition", "listStudyReports", "getStudyReport"].map((n) => [n, vi.fn()])))
vi.mock("@/server-actions/study", () => actions)
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
const url = vi.hoisted(() => ({ search: "" }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/market", useSearchParams: () => new URLSearchParams(url.search) }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}

const { StudyScreen } = await import("./study-screen")

const ok = <T,>(data: T) => ({ data, error: null })
const plain = (el: Element | null) => (el?.textContent ?? "").replace(/\u00a0/g, " ")
const market = { key: "energia", name: "Energía" }
const category = { id: "k1", name: "Paneles", path: "paneles" }
const asked = { basis: "OFERTADO" as const, day: "2026-12-23", minOffers: 3, market: null, category: null }
const seen = { from: "2026-12-01", to: "2026-12-22" }
const none = { dubious: 0, unavailable: 0, withoutPrice: 0, withoutUsd: 0, requests: 0 }
const figures = { offers: 8, sellers: 5, status: "OK" as const, min: "90.0000", median: "100.0000", max: "140.0000", unit: "USD/W", minUnit: "0.180000", medianUnit: "0.200000", maxUnit: "0.280000", rates: { offers: 3, series: ["BCC"], from: "2026-12-01", to: "2026-12-20" }, ...seen }
const few = { ...figures, offers: 2, sellers: 2, status: "DATOS_INSUFICIENTES" as const, min: null, median: null, max: null, minUnit: null, medianUnit: null, maxUnit: null }
const PANEL = { id: "p1", brand: "Demo", model: "SX-550", market, category }
const CABLE = { id: "p2", brand: "Demo", model: "Cable", market, category }

const OVERVIEW: StudyOverview = {
  ...asked, ...seen, offers: 12, sellers: 7, competitors: 3, products: 2, withoutProduct: 2, withoutCategory: 0, rates: null, excluded: { ...none, dubious: 2 },
  sources: [{ id: "h1", name: "Web Demo", type: "MANUAL", offers: 12, lastSeenOn: "2026-12-22" }],
  markets: [{ ...market, offers: 12, sellers: 7, products: 2, pct: 100 }],
  categories: [{ ...category, market, offers: 12, sellers: 7, products: 2, status: "OK", measuredOffers: 10, unit: "USD/W", minUnit: "0.180000", medianUnit: "0.200000", maxUnit: "0.280000", comparable: true }],
  historyFrom: "2026-12-01", historyTo: "2026-12-22",
}
const MOST: MostOffered = { ...asked, offers: 12, excluded: none, withoutProduct: 2, total: 2, items: [{ rank: 1, product: PANEL, pct: 66.67, ...figures }, { rank: 2, product: CABLE, pct: 16.67, ...few }] }
const point = (day: string, offers: number, median: string | null) => ({ day, offers, status: median ? ("OK" as const) : ("DATOS_INSUFICIENTES" as const), median, medianUnit: null })
const SERIES = [point("2026-11-25", 4, "80.0000"), point("2026-12-16", 5, "95.0000"), point("2026-12-18", 2, null), point("2026-12-23", 8, "100.0000")]
const UP = { status: "OK" as const, day: "2026-12-16", offers: 5, median: "95.0000", pct: 5.26, direction: "SUBE" as const }
const NO_CHANGE = { status: "DATOS_INSUFICIENTES" as const, day: null, offers: 0, median: null, pct: null, direction: null }
const TRENDS: Trends = {
  ...asked, stablePct: 1, excluded: none, total: 2,
  items: [{ product: PANEL, ...figures, change7: UP, change30: { ...UP, day: "2026-11-25", pct: 25 }, series: SERIES }, { product: CABLE, ...few, change7: NO_CHANGE, change30: NO_CHANGE, series: [point("2026-12-23", 2, null)] }],
}
const SHARE: Share = { ...asked, offers: 12, sellers: 7, excluded: none, total: 3, items: [{ competitorId: "c1", name: "Tienda Demo", offers: 6, products: 2, pct: 50 }], unidentified: { offers: 2, sellers: 2, pct: 16.67 } }
const OWN = { storeProductId: "s1", name: "Panel nuestro", sku: "A1", day: "2026-12-22", available: true, priceUsd: "150.0000", priceUnit: "0.300000", diffPct: 50, position: "POR_ENCIMA" as const, cheaperOffers: 8 }
const POSITION: StudyPosition = { basis: "OFERTADO", day: "2026-12-23", minOffers: 3, inLinePct: 5, product: PANEL, market: { ...figures, excluded: none }, ownHidden: false, own: [OWN] }
const REPORT: ReportsPage["items"][number] = { id: "r1", title: "Paneles en diciembre", market: null, periodFrom: "2026-12-01", periodTo: "2026-12-20", createdBy: "AGENTE", author: "Ana", createdAt: "2026-12-21T03:00:00.000Z" }
const REPORT_FULL: StudyReport = { ...REPORT, body: "<b>Suben</b> los paneles", figures: [{ label: "Mediana ofertada", value: "100", unit: "USD", day: "2026-12-20", offers: 8 }], sources: [{ title: "Web Demo", url: "javascript:alert(1)", date: "2026-12-19" }] }

const show = async (search = "", permissions = ["estudio.ver", "competidores.ver"]) => {
  url.search = search
  await act(async () => void render(<PermissionsProvider permissions={permissions}><StudyScreen /></PermissionsProvider>))
}

beforeEach(() => {
  actions.getStudyOverview.mockResolvedValue(ok(OVERVIEW))
  actions.getMostOffered.mockResolvedValue(ok(MOST))
  actions.getStudyTrends.mockResolvedValue(ok(TRENDS))
  actions.getStudyShare.mockResolvedValue(ok(SHARE))
  actions.getStudyPosition.mockResolvedValue(ok(POSITION))
  actions.listStudyReports.mockResolvedValue(ok({ items: [REPORT], total: 1, page: 1, pageSize: 25 }))
  actions.getStudyReport.mockResolvedValue(ok(REPORT_FULL))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe("cuentas", () => {
  it("solo se dibujan los días del periodo con cifra", () => {
    expect(trendPoints(SERIES, "2026-12-23", 7)).toEqual({ days: SERIES.slice(1), points: [{ date: "2026-12-16", price: "95.0000" }, { date: "2026-12-23", price: "100.0000" }] })
    expect(trendPoints(SERIES, "2026-12-23", 30).points).toHaveLength(3)
  })

  it("un cambio dice el sentido con palabras y desde cuándo", () => {
    expect(changeText(UP)).toMatch(/^Sube un 5[.,]26 % desde el 16 dic 2026$/)
    expect(changeText({ ...UP, pct: -3, direction: "BAJA" })).toBe("Baja un 3 % desde el 16 dic 2026")
    expect(changeText({ ...UP, pct: 0.4, direction: "ESTABLE" })).toBe("Estable desde el 16 dic 2026")
    expect(changeText(NO_CHANGE)).toBe("Datos insuficientes")
  })

  it("el reparto suma el total: lo que no cabe va junto", () => expect(shareRest(SHARE)).toEqual({ competitors: 2, offers: 4, pct: 33.33 }))

  it("la escala incluye nuestro precio aunque se salga del mercado; sin cifras no hay escala", () => {
    expect(positionScale(POSITION)).toMatchObject({ low: "90.0000", high: "150.0000", min: 0, own: [{ id: "s1", at: 100 }] })
    expect(positionScale({ market: { ...few, excluded: none }, own: [OWN] })).toBeNull()
  })
})

describe("pantalla", () => {
  it.each(["", "tab=tendencias", "tab=reparto", "tab=posicion&product=p1"])("«%s»: cada gráfico dice «Ofertado», cuántas ofertas y la fecha; nunca habla de ventas", async (search) => {
    await show(search)
    const notes = screen.getAllByText("Ofertado").map((b) => plain(b.closest("p")))
    expect(notes.length).toBeGreaterThan(0)
    for (const note of notes) expect(note).toMatch(/\d+ ofertas?.*23 dic 2026/)
    expect(document.body.textContent).not.toMatch(/vendid|\bventas?\b/i)
  })

  it("lo más ofertado: barras con su valor escrito, y sin cifra donde hay menos de 3 ofertas", async () => {
    await show()
    const bars = within(screen.getByRole("list", { name: "Productos por número de ofertas" })).getAllByRole("listitem")
    expect(plain(bars[0])).toMatch(/Demo SX-550.*8 ofertas · 66[.,]67 %/)
    const cable = screen.getAllByText("Demo Cable").map((e) => e.closest("tr")).find(Boolean)!
    expect(within(cable).getAllByText("Datos insuficientes")).toHaveLength(3)
  })

  it("con menos ofertas del mínimo no se dibujan barras", async () => {
    actions.getStudyOverview.mockResolvedValue(ok({ ...OVERVIEW, offers: 2 }))
    actions.getMostOffered.mockResolvedValue(ok({ ...MOST, offers: 2 }))
    await show()
    expect(screen.queryByRole("list", { name: /por número de ofertas/ })).toBeNull()
    expect(screen.getAllByText(/2 ofertas y hacen falta 3/)).toHaveLength(2)
  })

  it("tendencias: la gráfica se recorre con el teclado y con pocos días no se dibuja", async () => {
    await show("tab=tendencias&period=7")
    const chart = screen.getByRole("slider", { name: /Mediana ofertada de Demo SX-550/ })
    fireEvent.keyDown(chart, { key: "Home" })
    expect(chart.getAttribute("aria-valuetext")).toContain("16 dic 2026")
    expect(screen.getByText(/1 día no tiene ofertas suficientes/)).toBeTruthy()
    await pickOption("Producto", "Demo Cable")
    expect(screen.queryByRole("slider")).toBeNull()
    expect(screen.getByText(/Ningún día de los últimos 7 tiene 3 ofertas/)).toBeTruthy()
  })

  it("reparto: enlaza la competencia solo a quien puede verla", async () => {
    await show("tab=reparto")
    expect(screen.getByRole("link", { name: "Tienda Demo" }).getAttribute("href")).toBe("/competitors/c1")
    expect(screen.getByText("2 competencias más")).toBeTruthy()
    cleanup()
    await show("tab=reparto", ["estudio.ver"])
    expect(screen.queryByRole("link", { name: "Tienda Demo" })).toBeNull()
  })

  it("posición: dice en palabras dónde queda nuestro precio", async () => {
    await show("tab=posicion&product=p1")
    expect(screen.getByText("Por encima")).toBeTruthy()
    expect(document.body.textContent).toContain("3 ofertas en otra moneda, en USD con la tasa BCC del 1 dic 2026 al 20 dic 2026.")
    expect(screen.getByText("Un 50 % más que la mediana. 8 de 8 ofertas piden menos.")).toBeTruthy()
  })

  it("posición: sin permiso de tienda lo dice; con pocas ofertas no dibuja", async () => {
    actions.getStudyPosition.mockResolvedValue(ok({ ...POSITION, market: { ...few, excluded: none }, ownHidden: true, own: [] }))
    await show("tab=posicion&product=p1")
    expect(screen.getByText(/hace falta el permiso para ver la tienda/)).toBeTruthy()
    expect(screen.getByText(/Datos insuficientes: 2 ofertas/)).toBeTruthy()
    expect(screen.queryByText("Del mínimo al máximo ofertado")).toBeNull()
  })

  it("el informe se enseña como texto y no enlaza direcciones peligrosas", async () => {
    await show("tab=informes")
    await act(async () => void fireEvent.click(screen.getByText("Paneles en diciembre")))
    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByText("<b>Suben</b> los paneles")).toBeTruthy()
    expect(within(dialog).queryByRole("link")).toBeNull()
  })

  it("los filtros de la dirección llegan a todas las consultas", async () => {
    await show(`market=energia&category=k1`)
    const filter = { market: "energia", category: "k1" }
    expect(actions.getStudyOverview).toHaveBeenCalledWith(filter)
    expect(actions.getMostOffered).toHaveBeenCalledWith({ ...filter, limit: 100 })
  })

  it("un fallo se dice y se puede reintentar", async () => {
    actions.getStudyShare.mockResolvedValue({ data: null, error: "Algo ha fallado", status: 500 })
    await show("tab=reparto")
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Reintentar" })).toBeTruthy()
  })
})

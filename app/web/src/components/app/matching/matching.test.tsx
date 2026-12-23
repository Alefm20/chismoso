import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { MarketImportPreview, MarketImportRow } from "@/lib/api/matching-types"

const matching = vi.hoisted(() => Object.fromEntries(["getMatchQueue", "refreshSuggestions", "confirmMatch", "rejectMatch", "chooseMatch", "commitMarketImport"].map((n) => [n, vi.fn()])))
vi.mock("@/server-actions/matching", () => matching)
const market = vi.hoisted(() => ({ getOffer: vi.fn() }))
vi.mock("@/server-actions/market", () => market)
const products = vi.hoisted(() => Object.fromEntries(["getCatalogSetup", "listModels", "createModel", "createProduct", "updateModel", "updateProduct"].map((n) => [n, vi.fn()])))
vi.mock("@/server-actions/products", () => products)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}

const { MatchQueueScreen } = await import("./match-queue-screen")
const { MarketImportScreen } = await import("./market-import-screen")
const { importSummary, likeness, toMarketRow } = await import("./matching-utils")

const ok = <T,>(data: T) => ({ data, error: null })
const fail = (error: string, code: string | null = null, status = 409) => ({ data: null, error, code, status, fieldErrors: {}, details: {} })

const offer = (id: string, title: string, over = {}) => ({
  id, title, externalId: id, kind: "OFERTA", itemType: "PRODUCTO", categoryId: null, brand: null, sku: null, channel: { id: "ch", name: "Excel", type: "IMPORTACION" }, competitor: null,
  hasSellerName: false, hasSellerPhone: false, province: null, price: "100.0000", currency: "USD", priceUsd: "100.0000", usdMissing: false, confidence: "RUMOR", note: null, condition: null, url: null,
  available: true, firstSeenAt: "2026-12-20T17:00:00Z", lastSeenAt: "2026-12-20T17:00:00Z", match: null, ...over,
})
const suggestion = (id: string, model: string, over = {}) => ({
  id, masterProductId: `m-${id}`, brand: "Demo", model, market: "energia", categoryPath: "energia/paneles", comparableQty: "550.0000", comparableUnit: "USD/W", confidence: "0.9500", method: "EXACTO",
  reasons: [`Lleva el modelo exacto ${model}`], warnings: [], blocked: [], ...over,
})
const A = { offer: offer("o1", "Panel Demo SX-550"), suggestions: [suggestion("s1", "SX-550"), suggestion("s2", "SX-545", { confidence: "0.6000", warnings: ["Solo coinciden la marca y la medida: comprueba el modelo"] })] }
const B = { offer: offer("o2", "Inversor Demo H-5"), suggestions: [suggestion("s3", "H-5")] }
/** La cola de verdad: lo que se resuelve sale de ella. */
let pending: (typeof A)[] = []

const show = (ui: React.ReactNode, permissions = ["ofertas.ver", "ofertas.editar", "catalogo.ver"]) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))
const heading = (name: string) => screen.findByRole("heading", { level: 2, name })

beforeEach(() => {
  pending = [A, B]
  matching.getMatchQueue.mockImplementation(async ({ page }: { page: number }) => ok({ items: pending.slice(page - 1, page), total: pending.length, page, pageSize: 1 }))
  products.getCatalogSetup.mockResolvedValue(ok({ markets: [{ key: "energia", name: "Energía", comparableUnit: "USD/W", attributeSchema: {} }], categories: [{ id: "c3", marketKey: "energia", parentId: null, name: "Paneles", path: "energia/paneles", depth: 0, productCount: 0 }] }))
  products.listModels.mockResolvedValue(ok({ items: [{ id: "m9", brand: "Demo", model: "Z-9", market: { key: "energia", name: "Energía" }, category: { id: "c3", name: "Paneles", path: "energia/paneles" } }], total: 1, page: 1, pageSize: 20 }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.resetAllMocks()
})

describe("cola de emparejar", () => {
  it("enseña por qué se sugiere cada producto y qué comprobar, sin decidir nada", async () => {
    show(<MatchQueueScreen />)
    await heading("Panel Demo SX-550")
    const first = screen.getByRole("group", { name: "Sugerencia 1: Demo SX-550" })
    expect(within(first).getByText("Lleva el modelo exacto SX-550")).toBeTruthy()
    expect(within(first).getByText("Parecido: 95 %")).toBeTruthy()
    expect(within(screen.getByRole("group", { name: "Sugerencia 2: Demo SX-545" })).getByText(/comprueba el modelo/)).toBeTruthy()
    expect(screen.getByText("Oferta 1 de 2")).toBeTruthy()
    expect(matching.confirmMatch).not.toHaveBeenCalled()
  })

  it("confirmar empareja esa sugerencia una sola vez y pasa a la siguiente, con el foco en su título", async () => {
    matching.confirmMatch.mockImplementation(async () => {
      pending = [B]
      return ok({})
    })
    show(<MatchQueueScreen />)
    await heading("Panel Demo SX-550")
    const button = screen.getByRole("button", { name: "Es este: Demo SX-550" })
    await act(async () => {
      fireEvent.click(button)
      fireEvent.click(button)
    })
    const next = await heading("Inversor Demo H-5")
    expect(matching.confirmMatch.mock.calls).toEqual([["s1"]])
    expect(document.activeElement).toBe(next)
    expect(screen.getByRole("link", { name: "Abrir esa oferta" }).getAttribute("href")).toBe("/matching?offer=o1")
  })

  it("rechazar quita solo esa sugerencia; con la última, la oferta sale de la cola", async () => {
    matching.rejectMatch.mockResolvedValue(ok({}))
    show(<MatchQueueScreen />)
    await heading("Panel Demo SX-550")
    await press(screen.getByRole("button", { name: "No es este: Demo SX-550" }))
    expect(screen.queryByRole("button", { name: /SX-550/ })).toBeNull()
    expect(screen.getByRole("heading", { level: 2, name: "Panel Demo SX-550" })).toBeTruthy()
    pending = [B]
    await press(screen.getByRole("button", { name: "No es este: Demo SX-545" }))
    await heading("Inversor Demo H-5")
    expect(matching.rejectMatch.mock.calls).toEqual([["s1"], ["s2"]])
  })

  it("tras rechazar una, saltar basta una vez y no deja ninguna sin ver", async () => {
    matching.rejectMatch.mockResolvedValue(ok({}))
    show(<MatchQueueScreen />)
    await heading("Panel Demo SX-550")
    await press(screen.getByRole("button", { name: "No es este: Demo SX-550" }))
    // Sigue primera en la cola: hay que pasar a la segunda.
    pending = [{ ...A, suggestions: A.suggestions.slice(1) }, B]
    await press(screen.getByRole("button", { name: "Saltar" }))
    await heading("Inversor Demo H-5")
    expect(screen.getByText("Oferta 2 de 2")).toBeTruthy()
  })

  it("si al rechazar baja en la cola, saltar enseña la que ocupa su sitio", async () => {
    matching.rejectMatch.mockResolvedValue(ok({}))
    show(<MatchQueueScreen />)
    await heading("Panel Demo SX-550")
    await press(screen.getByRole("button", { name: "No es este: Demo SX-550" }))
    pending = [B, { ...A, suggestions: A.suggestions.slice(1) }]
    await press(screen.getByRole("button", { name: "Saltar" }))
    await heading("Inversor Demo H-5")
    expect(screen.getByText("Oferta 1 de 2")).toBeTruthy()
  })

  it("lo que ya no es equivalente no se puede confirmar", async () => {
    pending = [{ ...A, suggestions: [suggestion("s1", "SX-550", { blocked: ["Son de distinto mercado"] })] }]
    show(<MatchQueueScreen />)
    expect(((await screen.findByRole("button", { name: "Es este: Demo SX-550" })) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText("Son de distinto mercado")).toBeTruthy()
  })

  it("si otra persona ya decidió, lo dice y recarga", async () => {
    matching.confirmMatch.mockImplementation(async () => {
      pending = [B]
      return fail("Otra persona ya decidió sobre esta sugerencia.", "MATCH_NOT_PENDING")
    })
    show(<MatchQueueScreen />)
    await press(await screen.findByRole("button", { name: "Es este: Demo SX-550" }))
    await heading("Inversor Demo H-5")
    expect(toast.error).toHaveBeenCalledWith("Otra persona ya decidió sobre esta sugerencia.")
    expect(screen.queryByText(/queda emparejada/)).toBeNull()
  })

  it("teclado: el número solo lleva a la sugerencia, S salta y A vuelve; mantenida o sin atajos no hace nada", async () => {
    show(<MatchQueueScreen />)
    await heading("Panel Demo SX-550")
    fireEvent.keyDown(document.body, { key: "2" })
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Es este: Demo SX-545" }))
    expect(matching.confirmMatch).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: "s", repeat: true })
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "s" })
    expect(screen.getByText("Oferta 1 de 2")).toBeTruthy()
    fireEvent.keyDown(document.body, { key: "s" })
    await heading("Inversor Demo H-5")
    await waitFor(() => expect((screen.getByRole("button", { name: "Anterior" }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.keyDown(document.body, { key: "a" })
    await heading("Panel Demo SX-550")
    await press(screen.getByRole("checkbox", { name: /Atajos/ }))
    fireEvent.keyDown(document.body, { key: "s" })
    expect(screen.getByText("Oferta 1 de 2")).toBeTruthy()
  })

  it("al final dice cuántas se han saltado y deja volver", async () => {
    pending = [B]
    show(<MatchQueueScreen />)
    await heading("Inversor Demo H-5")
    await press(screen.getByRole("button", { name: "Saltar" }))
    await screen.findByText(/Queda 1 oferta que has saltado/)
    await press(screen.getByRole("button", { name: "Volver al principio" }))
    await heading("Inversor Demo H-5")
  })

  it("una oferta ya emparejada se abre por su dirección y se cambia a mano, diciendo que se cambia", async () => {
    pending = []
    market.getOffer.mockResolvedValue(ok(offer("o1", "Panel Demo SX-550", { match: { id: "x", masterProductId: "m1", brand: "Demo", model: "SX-550", status: "CONFIRMADO", method: "EXACTO", confidence: "1" } })))
    matching.chooseMatch.mockResolvedValue(ok({}))
    show(<MatchQueueScreen offerId="o1" />)
    await heading("Panel Demo SX-550")
    expect(screen.getByText(/Ahora está emparejada/).textContent).toContain("Demo SX-550")
    await press(screen.getByRole("combobox", { name: /Cambiar a otra marca y modelo/ }))
    await press(await screen.findByRole("option", { name: /Demo Z-9/ }))
    await press(screen.getByRole("button", { name: "Cambiar a esta" }))
    expect(matching.chooseMatch).toHaveBeenCalledWith("o1", "m9", true)
  })

  it("sin permiso lo dice", async () => {
    matching.getMatchQueue.mockResolvedValue(fail("No", "FORBIDDEN", 403))
    show(<MatchQueueScreen />)
    await screen.findByText("No tienes permiso para ver esto")
  })
})

const row = (n: number, over: Partial<MarketImportRow> = {}): MarketImportRow => ({ sheet: "Precios", row: n, status: "NUEVA", title: `Panel ${n}`, date: "2026-12-20", price: "100.0000", currency: "USD", pricesToAdd: 1, seller: "SIN_REGISTRAR", competitor: null, errors: [], warnings: [], ...over })
const PREVIEW: MarketImportPreview = {
  previewId: "pv1", fileName: "precios.xlsx", format: "PRECIOS", sheets: ["Precios", "Evolución"], ignoredSheets: ["Notas"], needsCurrency: false, fileRate: "420.0000", expiresAt: "2026-12-23T18:00:00Z",
  total: 3, valid: 2, invalid: 1, offersToCreate: 1, offersToUpdate: 0, pricesToAdd: 1, usdMissing: 0, unregisteredSellers: 1,
  rows: [row(2), row(3, { status: "SIN_CAMBIOS", pricesToAdd: 0 }), row(4, { status: "ERROR", pricesToAdd: 0, seller: null, errors: ["Falta el producto"] })],
}
const DONE = { complete: true, message: null, offersCreated: 1, offersUpdated: 0, pricesAdded: 1, usdMissing: 0, competitorsCreated: 1, suggestions: 2, skipped: 1, offersPending: 0 }

describe("importar precios", () => {
  const upload = async (...previews: MarketImportPreview[]) => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    for (const p of previews) fetchMock.mockResolvedValueOnce(Response.json(p, { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    const { container } = show(<MarketImportScreen />)
    await act(async () => void fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "precios.xlsx")] } }))
    await screen.findByRole("table", { name: "Vista previa de la importación" })
    return fetchMock
  }

  it("enseña qué entra, qué se repite y qué falla antes de guardar; confirmar carga esa vista previa", async () => {
    matching.commitMarketImport.mockResolvedValue(ok(DONE))
    await upload(PREVIEW)
    expect(matching.commitMarketImport).not.toHaveBeenCalled()
    const lines = within(screen.getByRole("table")).getAllByRole("row").slice(1).map((r) => r.textContent)
    expect(lines[0]).toContain("Falta el producto")
    expect(lines[1]).toContain("Oferta nueva")
    expect(lines[2]).toContain("Ya estaba")
    expect(screen.getByText(/No se han leído: Notas/)).toBeTruthy()
    await press(screen.getByRole("checkbox", { name: /tiendas sin registrar \(1\)/ }))
    await press(screen.getByRole("button", { name: "Importar 1 fila con datos nuevos" }))
    expect(matching.commitMarketImport.mock.calls).toEqual([["pv1", true]])
    expect(within(await screen.findByRole("status", { name: "Resultado de la importación" })).getByRole("link", { name: "Emparejar ofertas" }).getAttribute("href")).toBe("/matching")
  })

  it("sin moneda la pide y vuelve a leer el mismo archivo con ella", async () => {
    const without = { ...PREVIEW, needsCurrency: true, rows: [row(2, { status: "ERROR", currency: null, errors: ["Falta la moneda del precio"] })] }
    const fetchMock = await upload(without, PREVIEW)
    expect((screen.getByRole("button", { name: /^Importar 0/ }) as HTMLButtonElement).disabled).toBe(true)
    await pickOption("Moneda de los precios que no la dicen", "CUP")
    await screen.findByRole("button", { name: "Importar 1 fila con datos nuevos" })
    const sent = fetchMock.mock.calls.map(([, init]) => init.body as FormData)
    expect(sent.map((b) => [b.get("currency"), (b.get("file") as File).name])).toEqual([[null, "precios.xlsx"], ["CUP", "precios.xlsx"]])
  })

  it("si se queda a medias lo dice y deja confirmar otra vez", async () => {
    matching.commitMarketImport.mockResolvedValue(ok({ ...DONE, complete: false, message: "Carga incompleta: faltan 5 ofertas de 10." }))
    await upload(PREVIEW)
    const button = screen.getByRole("button", { name: /^Importar 1/ })
    await press(button)
    expect(screen.getByRole("alert").textContent).toContain("faltan 5 ofertas")
    expect(screen.queryByRole("status", { name: "Resultado de la importación" })).toBeNull()
    expect((button as HTMLButtonElement).disabled).toBe(false)
  })
})

describe("textos", () => {
  it("una fila con error nunca cuenta como buena, aunque no traiga motivo", () => {
    expect(toMarketRow(row(2, { status: "ERROR", errors: [] })).errors).toEqual(["No se puede cargar"])
  })
  it("un precio sin moneda enseña el número, para encontrar la fila", () => {
    expect(toMarketRow(row(2, { currency: null })).values.price).toBe("100.0000 (sin moneda)")
  })
  it("si todo estaba ya, lo dice", () => {
    expect(importSummary({ ...PREVIEW, invalid: 0, offersToCreate: 0, pricesToAdd: 0 })).toEqual(["No hay nada nuevo que cargar: todo lo del archivo ya estaba."])
  })
  it("el parecido no se redondea hacia arriba", () => {
    expect([likeness("0.9950"), likeness("0.5800"), likeness("1.0000")]).toEqual(["99 %", "58 %", "100 %"])
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { StorePhoto } from "@/lib/api/store-types"
import { groupIssues, paidText, soldText, stockText, storeChart, warningTexts } from "./store-labels"

const actions = vi.hoisted(() => Object.fromEntries(["getStoreStatus", "requestStoreSync", "listStoreProducts", "getStoreHistory", "linkStoreProduct", "createFromStore", "unlinkStoreProduct"].map((n) => [n, vi.fn()])))
vi.mock("@/server-actions/store", () => actions)
const products = vi.hoisted(() => ({ listProducts: vi.fn() }))
vi.mock("@/server-actions/products", () => products)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}

const { StoreScreen } = await import("./store-connection")
const { ProductStore } = await import("./product-store")

const ok = <T,>(data: T) => ({ data, error: null })
const page = <T,>(items: T[]) => ok({ items, total: items.length, page: 1, pageSize: 25 })
const PHOTO: StorePhoto = {
  day: "2026-12-23", readAt: "2026-12-23T11:00:00.000Z", currency: "USD", price: "120.0000", salePrice: "99.5000", priceFrom: null, priceTo: null, priceUsd: "120.0000", salePriceUsd: "99.5000",
  priceFromUsd: null, priceToUsd: null, rate: "1", rateDate: "2026-12-23", rateSeries: null, available: true, stock: "7.0000", sold: "40.0000", soldInDay: "2.0000", soldNote: null, warnings: [],
}
const STORE_PRODUCT = {
  id: "s1", externalId: "product:1", kind: "product", name: "Panel Demo 550", slug: "panel", sku: "P-550", brand: null, categories: [], hasVariants: false, presence: "VISIBLE", hiddenAt: null,
  firstSeenAt: PHOTO.readAt, lastSeenAt: PHOTO.readAt, product: null as unknown, suggestion: { id: "p1", sku: "00012", name: "Panel Demo", reason: "NOMBRE", score: 0.6 } as unknown, pending: null as unknown, latest: PHOTO,
}
const RUN = { id: "r1", status: "COMPLETADA", queued: false, startedAt: PHOTO.readAt, endedAt: PHOTO.readAt, productsSeen: 2, catalogState: "COMPLETA", inventoryState: "COMPLETA", errors: [] as unknown[] }
const STATUS = { state: "CONECTADA", configurationError: null, hasAccount: true, currency: "USD", lastSyncAt: PHOTO.readAt, lastError: null, running: null as unknown, lastRun: RUN, historySince: "2026-12-01", products: { total: 2, unlinked: 1, pending: 0, createdLastRun: 3 as number | null } }
const show = (ui: React.ReactNode, permissions = ["tienda.ver", "tienda.configurar"]) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))

beforeEach(() => {
  actions.getStoreStatus.mockResolvedValue(ok(STATUS))
  actions.listStoreProducts.mockResolvedValue(page([STORE_PRODUCT]))
  actions.getStoreHistory.mockResolvedValue(ok({ product: STORE_PRODUCT, photos: [{ ...PHOTO, day: "2026-12-22", salePrice: "110.0000" }, PHOTO] }))
  actions.linkStoreProduct.mockResolvedValue(ok(STORE_PRODUCT))
  actions.createFromStore.mockResolvedValue(ok(STORE_PRODUCT))
  actions.unlinkStoreProduct.mockResolvedValue(ok(STORE_PRODUCT))
  actions.requestStoreSync.mockResolvedValue(ok(RUN))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe("conexión", () => {
  it("dice desde cuándo hay historial y cuántos faltan por unir, y permite leer ahora", async () => {
    show(<StoreScreen />)
    expect(await screen.findByText("1 dic 2026")).toBeTruthy()
    expect(screen.getByText(/1 producto no está unido/)).toBeTruthy()
    expect(screen.queryByText(/Faltan las credenciales/)).toBeNull()
    await press(screen.getByRole("button", { name: "Leer ahora" }))
    expect(actions.requestStoreSync).toHaveBeenCalledTimes(1)
  })

  it("sin credenciales avisa, y no hay dónde escribirlas", async () => {
    actions.getStoreStatus.mockResolvedValue(ok({ ...STATUS, hasAccount: false, lastRun: { ...RUN, inventoryState: "SIN_CONFIGURAR" } }))
    const { container } = show(<StoreScreen />)
    expect(await screen.findByText(/Faltan las credenciales de TioDomin/)).toBeTruthy()
    expect(container.querySelector("input")).toBeNull()
  })

  it("sin configurar no se puede leer", async () => {
    actions.getStoreStatus.mockResolvedValue(ok({ ...STATUS, state: "SIN_CONFIGURAR", hasAccount: false, lastRun: null, historySince: null }))
    show(<StoreScreen />)
    expect(await screen.findByText("Sin configurar")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Leer ahora" })).toBeNull()
  })

  it("con tienda.ver no se lee ni se une", async () => {
    show(<StoreScreen />, ["tienda.ver"])
    await screen.findByText("Conectada")
    expect(screen.queryByRole("button", { name: "Leer ahora" })).toBeNull()
    await press(screen.getByRole("tab", { name: "Productos" }))
    await screen.findByText("Panel Demo 550")
    expect(screen.queryByRole("button", { name: /Unir/ })).toBeNull()
  })
})

describe("artículos que se parecen a uno nuestro", () => {
  const PENDING = { ...STORE_PRODUCT, pending: { id: "p1", sku: "00012", name: "Panel Demo", archived: false } }
  beforeEach(() => {
    actions.getStoreStatus.mockResolvedValue(ok({ ...STATUS, products: { ...STATUS.products, pending: 1 } }))
    actions.listStoreProducts.mockResolvedValue(page([PENDING]))
  })

  it("«es el mismo» lo une y «es otro» lo crea", async () => {
    show(<StoreScreen />)
    await press(await screen.findByRole("button", { name: "Es el mismo: Panel Demo 550" }))
    expect(actions.listStoreProducts).toHaveBeenCalledWith({ pending: "true", page: 1, pageSize: 100 })
    expect(actions.linkStoreProduct).toHaveBeenCalledWith("s1", "p1")
    await waitFor(() => expect(actions.getStoreStatus).toHaveBeenCalledTimes(2))
    await press(await screen.findByRole("button", { name: "Es otro: Panel Demo 550" }))
    expect(actions.createFromStore).toHaveBeenCalledWith("s1")
  })

  it("sin permiso se ven, pero no se deciden", async () => {
    show(<StoreScreen />, ["tienda.ver"])
    expect(await screen.findByText(/se parece/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Es / })).toBeNull()
  })

  it("dice cuántos creó la última lectura, y sin pendientes no pregunta", async () => {
    actions.getStoreStatus.mockResolvedValue(ok(STATUS))
    show(<StoreScreen />)
    expect((await screen.findByText("Productos nuevos creados")).nextElementSibling?.textContent).toBe("3")
    expect(screen.queryByText("¿Es el mismo producto?")).toBeNull()
  })
})

describe("productos de la tienda", () => {
  it("lo sugerido solo se une cuando la persona lo confirma", async () => {
    show(<StoreScreen />)
    await press(await screen.findByRole("tab", { name: "Productos" }))
    await press(await screen.findByRole("button", { name: "Unir Panel Demo 550" }))
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByText(/el nombre se parece/)).toBeTruthy()
    expect(actions.linkStoreProduct).not.toHaveBeenCalled()
    await press(within(dialog).getByRole("button", { name: "Unir" }))
    await waitFor(() => expect(actions.linkStoreProduct).toHaveBeenCalledWith("s1", "p1"))
  })

  it("sin sugerencia hay que elegir uno", async () => {
    actions.listStoreProducts.mockResolvedValue(page([{ ...STORE_PRODUCT, suggestion: null }]))
    show(<StoreScreen />)
    await press(await screen.findByRole("tab", { name: "Productos" }))
    await press(await screen.findByRole("button", { name: "Unir Panel Demo 550" }))
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: "Unir" }))
    expect(await screen.findByText("Elige un producto", { selector: "p, p *" })).toBeTruthy()
    expect(actions.linkStoreProduct).not.toHaveBeenCalled()
  })

  it("filtra por existencias en el servidor, con lo que no se sabe aparte", async () => {
    show(<StoreScreen />)
    await press(await screen.findByRole("tab", { name: "Productos" }))
    await screen.findByText("Panel Demo 550")
    await pickOption(/^Existencias/, "Sin confirmar")
    await waitFor(() => expect(actions.listStoreProducts).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, stock: "SIN_CONFIRMAR" }))
  })

  it("al pulsar uno sale su evolución", async () => {
    show(<StoreScreen />)
    await press(await screen.findByRole("tab", { name: "Productos" }))
    await press((await screen.findByText("Panel Demo 550")).closest("tr")!)
    expect(await screen.findByRole("slider", { name: /Nuestro precio en TioDomin/ })).toBeTruthy()
    expect(actions.getStoreHistory).toHaveBeenCalledWith("s1", 30)
  })
})

describe("pestaña de la ficha de producto", () => {
  it("pide solo los unidos a ese producto; sin ninguno, dice dónde unirlo", async () => {
    actions.listStoreProducts.mockResolvedValue(page([]))
    show(<ProductStore productId="p1" />)
    expect((await screen.findByRole("link", { name: "Ir a Conexión TioDomin" })).getAttribute("href")).toBe("/settings/tiodomin")
    expect(actions.listStoreProducts).toHaveBeenCalledWith(expect.objectContaining({ productId: "p1" }))
  })
})

describe("textos", () => {
  const plain = (s: string) => s.replace(/\u00a0/g, " ")
  it("lo que no se sabe no sale como cero", () => {
    expect(stockText({ ...PHOTO, stock: null, available: null })).toBe("No se sabe")
    expect(stockText({ ...PHOTO, stock: null, available: false })).toBe("Puede estar agotado")
    expect(stockText({ ...PHOTO, stock: "0.0000", warnings: ["STOCK_ZERO_UNCERTAIN"] })).toBe("0, sin confirmar")
    expect(stockText({ ...PHOTO, warnings: ["STOCK_FROM_EARLIER_READ"] })).toBe("7 en una lectura anterior; puede estar agotado")
    expect(soldText({ ...PHOTO, soldInDay: null, soldNote: "HUECO_DE_DIAS" })).toBe("Faltan días antes")
    expect(soldText({ ...PHOTO, soldInDay: "0.0000" })).toBe("0")
    // El precio sin rebaja no es lo que se paga.
    expect(paidText({ ...PHOTO, salePrice: null })).toBe("Sin precio")
    expect(plain(paidText({ ...PHOTO, salePrice: null, priceFrom: "5.0000", priceTo: "9.0000" }))).toBe("De 5.00 USD a 9.00 USD")
  })

  it("la gráfica no mezcla monedas", () => {
    const cup = { ...PHOTO, day: "2026-12-22", currency: "CUP", salePrice: "42000.0000", salePriceUsd: "100.0000" }
    expect(storeChart([cup, PHOTO])).toMatchObject({ currency: "USD", omitted: 0, points: [{ price: "100.0000" }, { price: "99.5000" }] })
    expect(storeChart([{ ...cup, salePriceUsd: null }, PHOTO])).toMatchObject({ omitted: 1, points: [{ date: "2026-12-23" }] })
    expect(storeChart([cup])).toMatchObject({ currency: "CUP", points: [{ price: "42000.0000" }] })
  })

  it("un código desconocido no se enseña, y los fallos iguales salen juntos", () => {
    expect(warningTexts(["NUEVO"])).toEqual([])
    const issue = { stage: "detail", code: "NUEVO", message: "la tienda no respondió" }
    expect(groupIssues([issue, issue])).toEqual([{ message: "La tienda no respondió.", hint: null, count: 2 }])
  })
})

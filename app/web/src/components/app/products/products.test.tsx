import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { ImportPreviewRow } from "@/lib/api/catalog-types"

const actions = vi.hoisted(() =>
  Object.fromEntries(
    ["getCatalogSetup", "listProducts", "listModels", "getProduct", "createProduct", "updateProduct", "archiveProduct", "createModel", "updateModel", "createCategory", "renameCategory", "archiveCategory", "updateMarket", "commitImport"].map((n) => [n, vi.fn()]),
  ),
)
vi.mock("@/server-actions/products", () => actions)
const market = vi.hoisted(() => ({ getProductMarket: vi.fn() }))
vi.mock("@/server-actions/market", () => market)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => ({ id: "p1" }) }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}

const { ProductsScreen } = await import("./products-screen")
const { ProductDetail } = await import("./product-detail")
const { CategoriesScreen } = await import("./categories-screen")
const { ImportScreen } = await import("./import-screen")

const ok = <T,>(data: T) => ({ data, error: null })
const fail = (error: string, code: string, status = 409, details = {}) => ({ data: null, error, code, status, fieldErrors: {}, details })
const page = <T,>(items: T[]) => ok({ items, total: items.length, page: 1, pageSize: 25 })

const MARKETS = [
  { key: "energia", name: "Energía", comparableUnit: "USD/W", attributeSchema: { "x-comparable": "potencia_w", required: ["potencia_w"], properties: { potencia_w: { type: "number", minimum: 0, title: "Potencia (W)" }, bifacial: { type: "boolean", title: "Bifacial" } } } },
  { key: "toners", name: "Tóners", comparableUnit: "USD/página", attributeSchema: { properties: { paginas: { type: "integer", title: "Páginas" } } } },
]
const CATEGORIES = [
  { id: "c1", marketKey: "energia", parentId: null, name: "Inversores", path: "energia/inversores", depth: 0, productCount: 0 },
  { id: "c2", marketKey: "energia", parentId: "c1", name: "Híbridos", path: "energia/inversores/hibridos", depth: 1, productCount: 2 },
  { id: "c3", marketKey: "energia", parentId: null, name: "Paneles", path: "energia/paneles", depth: 0, productCount: 0 },
  { id: "c4", marketKey: "toners", parentId: null, name: "Láser", path: "toners/laser", depth: 0, productCount: 0 },
]
const MODEL = { id: "m1", brand: "Demo", model: "SX-550", aliases: ["SX550"], attributes: { potencia_w: 550, bifacial: true }, comparableQty: "550.0000", comparableUnit: "USD/W", market: { key: "energia", name: "Energía" }, category: { id: "c3", name: "Paneles", path: "energia/paneles" }, archivedAt: null }
const PRODUCT = { id: "p1", sku: "00012", name: "Panel Demo", stockOnHand: "1.2340", master: { id: "m1", brand: "Demo", model: "SX-550", comparableQty: "550.0000", comparableUnit: "USD/W", marketKey: "energia", categoryPath: "energia/paneles" }, store: null as unknown, archivedAt: null as string | null }

const VER = ["catalogo.ver"]
const COMPRAS = [...VER, "catalogo.editar"]
const DUENO = [...COMPRAS, "catalogo.maestro", "ofertas.ver"]
const show = (ui: React.ReactNode, permissions = DUENO) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })

beforeEach(() => {
  actions.getCatalogSetup.mockResolvedValue(ok({ markets: MARKETS, categories: CATEGORIES }))
  actions.listProducts.mockResolvedValue(page([PRODUCT]))
  actions.listModels.mockResolvedValue(page([MODEL]))
  actions.getProduct.mockResolvedValue(ok({ product: PRODUCT, model: MODEL, market: MARKETS[0] }))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe("lista de productos", () => {
  it("enseña el SKU con sus ceros, las existencias exactas y la categoría", async () => {
    show(<ProductsScreen />)
    const row = (await screen.findByText("00012")).closest("tr")!
    for (const text of ["Panel Demo", "1.234", "Demo SX-550"]) expect(within(row).getByText(text)).toBeTruthy()
    await waitFor(() => expect(within(row).getByText("Paneles")).toBeTruthy())
    fireEvent.click(row)
    expect(router.push).toHaveBeenCalledWith("/products/p1")
  })

  it("al cambiar de tipo de producto se vacía la categoría, que era de otro", async () => {
    show(<ProductsScreen />)
    await screen.findByText("00012")
    await pickOption(/^Categoría/, "Energía › Paneles")
    await waitFor(() => expect(actions.listProducts).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, category: "c3" }))
    await pickOption(/^Tipo/, "Tóners")
    await waitFor(() => expect(actions.listProducts).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, market: "toners" }))
  })

  it("con catalogo.ver solo se mira", async () => {
    show(<ProductsScreen />, VER)
    await screen.findByText("00012")
    expect(screen.queryByRole("button", { name: /Nuevo producto/ })).toBeNull()
    expect(screen.queryByRole("link", { name: /Importar/ })).toBeNull()
    fireEvent.click(screen.getByRole("tab", { name: "Marcas y modelos" }))
    await screen.findByText("SX-550")
    expect(screen.queryByRole("button", { name: /Nuevo modelo|Editar|Archivar/ })).toBeNull()
  })

  it("alta: lo ambiguo no se guarda; un SKU repetido lleva al producto que ya lo tiene", async () => {
    actions.createProduct.mockResolvedValue(fail("Ya tienes un producto con ese SKU.", "SKU_EXISTS", 409, { productId: "p9", archived: true }))
    show(<ProductsScreen />)
    await press(await screen.findByRole("button", { name: "Nuevo producto" }))
    const dialog = await screen.findByRole("dialog")
    type(within(dialog).getByLabelText("SKU"), " 007 ")
    type(within(dialog).getByLabelText("Nombre"), "Panel")
    type(within(dialog).getByLabelText("Existencias"), "1.234")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(within(dialog).getByRole("alert").textContent).toContain("dos maneras")
    expect(actions.createProduct).not.toHaveBeenCalled()
    type(within(dialog).getByLabelText("Existencias"), "2,5")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.createProduct).toHaveBeenCalledWith({ sku: "007", name: "Panel", stockOnHand: "2.5", masterProductId: null })
    expect(within(dialog).getByRole("link", { name: /archivado/ }).getAttribute("href")).toBe("/products/p9")
  })
})

describe("productos de TioDomin", () => {
  const store = (state: string, quantity: string | null = null, presence = "VISIBLE") => ({ presence, day: "2026-12-23", stock: { state, quantity } })

  it("llevan su marca y las existencias de la tienda, nunca un 0 si no se sabe", async () => {
    const of = (id: string, s: unknown) => ({ ...PRODUCT, id, sku: id, name: `Producto ${id}`, stockOnHand: "0.0000", store: s })
    actions.listProducts.mockResolvedValue(page([of("a", store("HAY")), of("b", store("NO_HAY")), of("c", store("HAY", "7.0000")), of("d", store("SIN_CONFIRMAR", null, "RETIRADO")), of("e", null)]))
    show(<ProductsScreen />)
    const row = async (id: string) => (await screen.findByText(`Producto ${id}`)).closest("tr")!.textContent
    expect(await row("a")).toMatch(/De TioDomin.*Hay/)
    expect(await row("b")).toMatch(/No hay/)
    expect(await row("c")).toMatch(/De TioDomin7/)
    expect(await row("d")).toMatch(/Ya no está en TioDomin.*Sin confirmar/)
    expect(await row("e")).not.toMatch(/TioDomin/)
  })

  it("en la ficha, lo escrito a mano va aparte", async () => {
    actions.getProduct.mockResolvedValue(ok({ product: { ...PRODUCT, store: store("HAY") }, model: MODEL, market: MARKETS[0] }))
    show(<ProductDetail />)
    expect(await screen.findByText("Hay, según TioDomin el 23 dic 2026")).toBeTruthy()
    expect(screen.getByText("Existencias escritas a mano").nextElementSibling?.textContent).toBe("1.234")
  })
})

describe("marcas y modelos", () => {
  const openModels = async (permissions = DUENO) => {
    show(<ProductsScreen />, permissions)
    await screen.findByText("00012")
    fireEvent.click(screen.getByRole("tab", { name: "Marcas y modelos" }))
    await screen.findByText("SX-550")
  }

  it("alta: pide los datos de su tipo de producto", async () => {
    actions.createModel.mockResolvedValue(ok(MODEL))
    await openModels(COMPRAS)
    expect(screen.queryByRole("button", { name: /^(Editar|Archivar)/ })).toBeNull()
    await press(screen.getByRole("button", { name: "Nuevo modelo" }))
    const dialog = await screen.findByRole("dialog")
    await pickOption("Tipo de producto", "Energía")
    await pickOption("Categoría", "Inversores › Híbridos")
    type(within(dialog).getByLabelText("Marca"), "Demo")
    type(within(dialog).getByLabelText("Modelo"), "H-5")
    type(within(dialog).getByLabelText("Otros nombres"), "H5, H 5")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(within(dialog).getByText("Campo obligatorio")).toBeTruthy()
    type(within(dialog).getByLabelText(/Potencia \(W\)/), "5000")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.createModel).toHaveBeenCalledWith({ categoryId: "c2", brand: "Demo", model: "H-5", aliases: ["H5", "H 5"], attributes: { potencia_w: 5000 } })
  })

  it("si estaba archivado, quien puede lo recupera; Compras no", async () => {
    actions.createModel.mockResolvedValue(fail("Esa marca y modelo ya existe.", "MASTER_EXISTS", 409, { masterProductId: "m9", archived: true }))
    actions.updateModel.mockResolvedValue(ok(MODEL))
    const fill = async () => {
      await press(screen.getByRole("button", { name: "Nuevo modelo" }))
      const dialog = await screen.findByRole("dialog")
      await pickOption("Tipo de producto", "Tóners")
      await pickOption("Categoría", "Láser")
      type(within(dialog).getByLabelText("Marca"), "Demo")
      type(within(dialog).getByLabelText("Modelo"), "X")
      await press(within(dialog).getByRole("button", { name: "Guardar" }))
      return dialog
    }
    await openModels(COMPRAS)
    const denied = await fill()
    expect(within(denied).queryByRole("button", { name: "Recuperar" })).toBeNull()
    expect(within(denied).getByText(/Está archivada/)).toBeTruthy()
    cleanup()
    await openModels()
    const dialog = await fill()
    await press(within(dialog).getByRole("button", { name: "Recuperar" }))
    expect(actions.updateModel).toHaveBeenCalledWith("m9", { archived: false })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("archivar pide confirmación y dice qué pasa", async () => {
    actions.updateModel.mockResolvedValue(ok(MODEL))
    await openModels()
    await press(screen.getByRole("button", { name: "Archivar Demo SX-550" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toMatch(/productos que ya la tienen la conservan/)
    expect(actions.updateModel).not.toHaveBeenCalled()
    await press(within(dialog).getByRole("button", { name: "Archivar" }))
    expect(actions.updateModel).toHaveBeenCalledWith("m1", { archived: true })
  })
})

describe("ficha", () => {
  it("enseña el producto y los datos de su modelo, sin costos", async () => {
    const { container } = show(<ProductDetail />)
    await screen.findByRole("heading", { level: 1, name: "Panel Demo" })
    for (const text of ["00012", "1.234", "Potencia (W)", "550", "550 W", "Sí", "SX550"]) expect(screen.getAllByText(text).length, text).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/costo|coste|margen|precio de compra/i)
  })

  it("«Mercado» pide la comparación de su marca y modelo, no inventa datos y sin ofertas.ver no sale", async () => {
    const none = { requests: 0, unavailable: 0, withoutPrice: 0, withoutUsd: 0, dubious: 0 }
    market.getProductMarket.mockResolvedValue(ok({ product: { ...PRODUCT.master, market: "energia" }, current: { excluded: none }, sellers: [], truncated: false }))
    show(<ProductDetail />)
    fireEvent.click(await screen.findByRole("tab", { name: "Mercado" }))
    expect(await screen.findByText("Todavía no hay precios del mercado")).toBeTruthy()
    expect(market.getProductMarket).toHaveBeenCalledWith("m1")
    cleanup()
    show(<ProductDetail />, COMPRAS)
    await screen.findByRole("tab", { name: "Datos" })
    expect(screen.queryByRole("tab", { name: "Mercado" })).toBeNull()
  })

  it("al editar solo se manda lo que cambió", async () => {
    actions.updateProduct.mockResolvedValue(ok(PRODUCT))
    show(<ProductDetail />)
    await press(await screen.findByRole("button", { name: "Editar" }))
    const dialog = await screen.findByRole("dialog")
    expect((within(dialog).getByLabelText("Existencias") as HTMLInputElement).value).toBe("1.2340")
    type(within(dialog).getByLabelText("Nombre"), "Panel nuevo")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.updateProduct).toHaveBeenCalledWith("p1", { name: "Panel nuevo" })
  })

  it("archivar avisa de lo que pasa; archivado, solo se puede recuperar", async () => {
    actions.archiveProduct.mockResolvedValue(ok({ ok: true }))
    actions.updateProduct.mockResolvedValue(ok(PRODUCT))
    show(<ProductDetail />)
    await press(await screen.findByRole("button", { name: "Archivar" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toMatch(/No se borra/)
    actions.getProduct.mockResolvedValue(ok({ product: { ...PRODUCT, archivedAt: "2026-12-23T10:00:00Z" }, model: MODEL, market: MARKETS[0] }))
    await press(within(dialog).getByRole("button", { name: "Archivar" }))
    expect(await screen.findByText("Archivado")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull()
    await press(screen.getByRole("button", { name: "Recuperar" }))
    expect(actions.updateProduct).toHaveBeenCalledWith("p1", { archived: false })
  })

  it("si no existe, lo dice y se puede volver", async () => {
    actions.getProduct.mockResolvedValue(fail("Este producto no existe.", "NOT_FOUND", 404))
    show(<ProductDetail />)
    expect(await screen.findByText("Este producto no existe.")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Productos" })).toBeTruthy()
  })
})

describe("categorías", () => {
  it("Compras crea, pero no cambia ni archiva", async () => {
    actions.createCategory.mockResolvedValue(ok(CATEGORIES[0]))
    show(<CategoriesScreen />, COMPRAS)
    await press(await screen.findByRole("button", { name: "Nueva categoría" }))
    expect(screen.queryByRole("button", { name: /Cambiar|Archivar/ })).toBeNull()
    const dialog = await screen.findByRole("dialog")
    type(within(dialog).getByLabelText("Nombre"), "Cables")
    await press(within(dialog).getByRole("button", { name: "Crear" }))
    expect(actions.createCategory).toHaveBeenCalledWith({ marketKey: "energia", parentId: null, name: "Cables" })
  })

  it("con modelos dentro no se ofrece archivar; vacía, avisa de lo que arrastra", async () => {
    actions.getCatalogSetup.mockResolvedValue(ok({ markets: MARKETS, categories: [...CATEGORIES, { ...CATEGORIES[2], id: "c5", parentId: "c3", name: "Bifaciales", path: "energia/paneles/bifaciales", depth: 1 }] }))
    actions.archiveCategory.mockResolvedValue(fail("Esta categoría todavía tiene modelos.", "CATEGORY_HAS_PRODUCTS"))
    show(<CategoriesScreen />)
    await press(await screen.findByRole("button", { name: "Archivar Paneles" }))
    // Inversores no tiene modelos, pero Híbridos, que cuelga de ella, sí.
    expect(screen.queryByRole("button", { name: /Archivar (Inversores|Híbridos)/ })).toBeNull()
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Bifaciales")
    await press(within(dialog).getByRole("button", { name: "Archivar" }))
    expect(within(dialog).getByRole("alert").textContent).toContain("todavía tiene modelos")
  })
})

describe("importación", () => {
  const row = (over: Partial<ImportPreviewRow>): ImportPreviewRow => ({ row: 2, sku: "001", name: "Panel", stockOnHand: "4.0000", skuGenerated: false, errors: [], match: null, ...over })
  const rows = [
    row({ match: { masterProductId: "m1", brand: "Demo", model: "SX-550", by: "alias" } }),
    row({ row: 3, sku: "002", errors: ["El SKU ya existe en tu catálogo"] }),
    row({ row: 4, sku: "", errors: ["Falta el SKU"] }),
  ]
  const preview = { previewId: "v1", fileName: "p.xlsx", sheet: "Hoja 1", headerRow: 1, columns: { name: "Artículo", sku: "Código" }, total: 3, valid: 1, invalid: 2, expiresAt: "x", rows }
  const upload = async () => {
    const { container } = show(<ImportScreen />, COMPRAS)
    await act(async () => void fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "p.xlsx")] } }))
  }
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview, { status: 201 }))))

  it("dice antes de nada que los que ya están no cambian, y qué ha leído", async () => {
    show(<ImportScreen />, COMPRAS)
    expect(screen.getByText(/existencias no cambian/)).toBeTruthy()
    cleanup()
    await upload()
    for (const text of ["1 producto nuevo", "1 ya está", "1 con errores", "Falta el SKU", "Demo SX-550"]) expect(screen.getByText(text), text).toBeTruthy()
    expect(screen.getByText(/«Artículo»/)).toBeTruthy()
    expect(screen.getByText(/No hay columna de existencias/)).toBeTruthy()
  })

  it("un doble clic importa una vez, y el resultado cuenta lo creado y lo omitido", async () => {
    let finish: (v: unknown) => void = () => {}
    actions.commitImport.mockReturnValue(new Promise((r) => (finish = r)))
    await upload()
    fireEvent.click(screen.getByRole("checkbox", { name: /Unir/ }))
    const button = screen.getByRole("button", { name: "Importar 1 producto nuevo" })
    act(() => {
      button.click()
      button.click()
    })
    expect(actions.commitImport.mock.calls).toEqual([["v1", false]])
    await act(async () => finish(ok({ created: 1, matched: 0, skipped: 2 })))
    const done = screen.getByRole("status", { name: "Resultado de la importación" })
    expect(done.textContent).toContain("Productos creados1")
    expect(done.textContent).toContain("Ya estaban, sin cambios1")
    expect(done.textContent).toContain("Con errores, sin importar1")
  })

  it("si caducó o hubo un conflicto, lo explica y no da nada por hecho", async () => {
    actions.commitImport.mockResolvedValue(fail("Esta vista previa ya no vale", "NOT_FOUND", 404))
    await upload()
    await press(screen.getByRole("button", { name: "Importar 1 producto nuevo" }))
    expect(screen.getByRole("alert").textContent).toContain("ya no vale")
    expect(screen.queryByRole("status", { name: "Resultado de la importación" })).toBeNull()
  })
})

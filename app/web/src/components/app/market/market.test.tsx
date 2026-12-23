import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { replaceUrl, testUrl as url, useTestSearchParams } from "@/hooks/url.test-data"
import type { CompetitorDetail as Detail, Offer, OfferDetail, ProductMarketData } from "@/lib/api/market-types"

const actions = vi.hoisted(() =>
  Object.fromEntries(
    ["listCompetitors", "competitorOptions", "getCompetitor", "createCompetitor", "updateCompetitor", "archiveCompetitor", "readContacts", "createContact", "updateContact", "archiveContact", "listChannels", "createChannel", "listOffers", "getOffer", "createOffer", "updateOffer", "archiveOffer", "readSeller", "getProductMarket"].map((n) => [n, vi.fn()]),
  ),
)
vi.mock("@/server-actions/market", () => actions)
vi.mock("@/server-actions/products", () => ({ getCatalogSetup: async () => ({ data: { markets: [{ key: "energia", name: "Energía" }], categories: [] }, error: null }) }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => ({ id: "c1" }), usePathname: () => "/offers", useSearchParams: useTestSearchParams }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}

const { OffersScreen } = await import("./offers-screen")
const { OfferSheet } = await import("./offer-detail")
const { CompetitorsScreen } = await import("./competitors-screen")
const { CompetitorDetail } = await import("./competitor-detail")
const { ProductMarketPanel } = await import("./product-market-panel")

const ok = <T,>(data: T) => ({ data, error: null })
const fail = (error: string, code: string, status: number) => ({ data: null, error, code, status, fieldErrors: {}, details: {} })
const page = <T,>(items: T[]) => ok({ items, total: items.length, page: 1, pageSize: 25 })
const plain = (el: Element | null) => (el?.textContent ?? "").replace(/\u00a0/g, " ")

const OFFER: Offer = {
  id: "o1", title: "Panel Demo 550 W", externalId: "x1", kind: "OFERTA", itemType: "PRODUCTO", categoryId: null, brand: "Demo", sku: null,
  channel: { id: "h1", name: "Web de la tienda", type: "MANUAL" }, competitor: { id: "c1", name: "Tienda Demo" }, hasSellerName: false, hasSellerPhone: false, province: "La Habana",
  price: "33300.0000", currency: "CUP", priceUsd: "79.2857", usdMissing: false, confidence: "RUMOR", note: null, condition: "Usado", url: "https://www.demo.example/p/1", available: true,
  firstSeenAt: "2026-12-01T17:00:00.000Z", lastSeenAt: "2026-12-20T17:00:00.000Z", archivedAt: null, match: null,
}
const NO_RATE: Offer = { ...OFFER, id: "o2", title: "Cable Demo", url: "javascript:alert(1)", price: "10.0000", currency: "MLC", priceUsd: null, usdMissing: true, confidence: "DUDOSO", condition: "Nuevo", competitor: null, available: false }
const point = (date: string, amount: string, amountUsd: string | null) => ({ date, amount, currency: "CUP", amountUsd, rate: amountUsd && "0.0023809524", rateDate: amountUsd && "2026-11-30", rateSeries: amountUsd && "BCC", usdMissing: !amountUsd })
const DETAIL: OfferDetail = {
  ...OFFER, hasSellerPhone: true, matches: [{ id: "x", masterProductId: "m1", brand: "Demo", model: "SX-550", status: "PENDIENTE", method: "ATRIBUTOS", confidence: "0.8200" }],
  history: [point("2026-11-10", "30000.0000", null), point("2026-12-01", "33300.0000", "79.2857")],
}
const SOURCE = { id: "h1", name: "Web de la tienda", type: "COMPETIDOR", baseUrl: "https://demo.example/", status: "ACTIVO", health: "DEGRADADO" as const, lastReadAt: "2026-12-20T09:00:00.000Z" }
const COMPETITOR: Detail = {
  id: "c1", name: "Tienda Demo", website: "https://demo.example/", province: "La Habana", channels: ["Revolico"], categories: ["Energía"], brands: ["Demo"], payment: "Efectivo", delivery: null, warranty: null, health: "DEGRADADO",
  sources: [SOURCE], lastReadAt: SOURCE.lastReadAt, offerCount: 2, contactCount: 1, archivedAt: null,
  history: [{ at: "2026-12-20T17:00:00.000Z", action: "competidores.editar", actorId: null, before: { payment: null, offerCount: 1 }, after: { payment: "Efectivo", offerCount: 2 } }],
}
const CONTACT = { id: "k1", name: "Persona Inventada", phone: "+53 5000 0000", email: null, createdAt: "2026-12-01T17:00:00.000Z" }

const VER = ["competidores.ver", "ofertas.ver", "canales.ver", "catalogo.ver", "tasas.ver"]
const EDITAR = [...VER, "competidores.editar", "ofertas.editar"]
const TODO = [...EDITAR, "contactos.ver"]
const show = (ui: React.ReactNode, permissions = TODO) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
const rowOf = async (text: string) => (await screen.findByText(text)).closest("tr")!

beforeEach(() => {
  url.search = ""
  router.replace.mockImplementation(replaceUrl)
  actions.listOffers.mockResolvedValue(page([OFFER, NO_RATE]))
  actions.listChannels.mockResolvedValue(ok([{ ...SOURCE, competitorId: null, offerCount: 2 }]))
  actions.getOffer.mockResolvedValue(ok(DETAIL))
  actions.listCompetitors.mockResolvedValue(page([COMPETITOR]))
  actions.competitorOptions.mockResolvedValue(ok({ provinces: ["La Habana"], channels: ["Revolico"], brands: ["Demo"] }))
  actions.getCompetitor.mockResolvedValue(ok(COMPETITOR))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe("ofertas", () => {
  it("cada precio lleva su moneda, su fecha y su equivalente con la tasa usada", async () => {
    show(<OffersScreen />)
    const text = plain(await rowOf("Panel Demo 550 W"))
    for (const part of ["33,300.00 CUP", "20 dic 2026", "79.29 USD", "1 USD = 420.00 CUP", "Usado", "Rumor", "Sin emparejar"]) expect(text).toContain(part)
    expect(document.body.textContent).not.toMatch(/vendid|ventas de/i)
  })

  it("sin tasa lo dice y lleva a elegirla; una dirección peligrosa no se enlaza", async () => {
    show(<OffersScreen />)
    const row = await rowOf("Cable Demo")
    expect(within(row).getByText("Sin tasa")).toBeTruthy()
    expect(within(row).getByRole("link", { name: /Elegir la tasa/ }).getAttribute("href")).toBe("/rates/usage")
    expect(within(row).getAllByRole("link")).toHaveLength(1)
    for (const text of ["Dudoso", "Nuevo", "Agotada o retirada"]) expect(within(row).getByText(text)).toBeTruthy()
  })

  it("solo con ofertas.ver se mira: ni botones, ni canales, ni enlaces a lo que no se puede abrir", async () => {
    show(<OffersScreen />, ["ofertas.ver"])
    const row = await rowOf("Cable Demo")
    expect(screen.queryByRole("button", { name: "Nueva oferta" })).toBeNull()
    expect(within(row).queryByRole("link")).toBeNull()
    expect(screen.queryByRole("link", { name: "Importar precios" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Tienda Demo" })).toBeNull()
    expect(actions.listChannels).not.toHaveBeenCalled()
  })

  it("filtra en el servidor", async () => {
    show(<OffersScreen />)
    await rowOf("Cable Demo")
    expect(screen.getByRole("link", { name: "Importar precios" }).getAttribute("href")).toBe("/offers/import")
    await pickOption(/^Confianza/, "Dudoso")
    await waitFor(() => expect(actions.listOffers).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, confidence: "DUDOSO" }))
    expect(url.search).toBe("confidence=DUDOSO")
  })

  it("un enlace la abre ya filtrada; otro enlace con la lista abierta cambia el filtro, y limpiar lo quita", async () => {
    url.search = "changed=7&kind=raro"
    show(<OffersScreen />)
    await rowOf("Cable Demo")
    expect(actions.listOffers).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, changedDays: 7 })
    act(() => void (url.search = "available=false"))
    await waitFor(() => expect(actions.listOffers).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, available: "false" }))
    await press(screen.getByRole("button", { name: "Limpiar filtros" }))
    await waitFor(() => expect(actions.listOffers).toHaveBeenLastCalledWith({ page: 1, pageSize: 25 }))
    expect(url.search).toBe("")
  })

  it("se abre una oferta desde su dirección", async () => {
    url.search = "offer=o1"
    show(<OffersScreen />)
    expect(await screen.findByRole("dialog", { name: "Panel Demo 550 W" })).toBeTruthy()
    expect(actions.getOffer).toHaveBeenCalledWith("o1")
  })

  it("alta: avisa de los teléfonos antes de guardar, no acepta un importe dudoso y no repite el canal si falla", async () => {
    actions.createChannel.mockResolvedValue(ok({ id: "h9", name: "Visita" }))
    actions.createOffer.mockResolvedValueOnce(fail("Falta configurar", "CONTACTS_NOT_CONFIGURED", 503)).mockResolvedValue(ok(DETAIL))
    show(<OffersScreen />)
    await rowOf("Cable Demo")
    await press(screen.getByRole("button", { name: "Nueva oferta" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(/se guardará como «\[teléfono\]»/)).toBeTruthy()
    await pickOption("Dónde se vio", "Otro sitio")
    type(within(dialog).getByLabelText("Nombre del sitio"), "Visita")
    type(within(dialog).getByLabelText("Producto"), "Batería Demo")
    type(within(dialog).getByLabelText("Precio"), "1.234")
    type(within(dialog).getByLabelText("Teléfono de quien vende"), "+53 5000 0000")
    const save = () => press(within(dialog).getByRole("button", { name: "Guardar" }))
    await save()
    expect(within(dialog).getByText(/dos maneras/)).toBeTruthy()
    expect(actions.createChannel).not.toHaveBeenCalled()
    type(within(dialog).getByLabelText("Precio"), "1234")
    await save()
    expect(within(dialog).getByText(/Borra el nombre y el teléfono/)).toBeTruthy()
    type(within(dialog).getByLabelText("Teléfono de quien vende"), "")
    await save()
    expect(actions.createChannel).toHaveBeenCalledTimes(1)
    expect(actions.createOffer).toHaveBeenLastCalledWith(expect.objectContaining({ channelId: "h9", title: "Batería Demo", price: "1234", currency: "CUP" }))
    expect(actions.createOffer.mock.lastCall![0]).not.toHaveProperty("sellerPhone")
  })
})

describe("detalle de una oferta", () => {
  const open = async (permissions = TODO) => {
    const onChanged = vi.fn(async () => {})
    show(<OfferSheet offerId="o1" onClose={() => {}} onChanged={onChanged} />, permissions)
    return { sheet: await screen.findByRole("dialog", { name: "Panel Demo 550 W" }), onChanged }
  }

  it("precio vigente, equivalente, tasa con su fecha y el historial entero", async () => {
    const { sheet } = await open()
    const text = plain(sheet)
    for (const part of ["33,300.00 CUP", "79.29 USD", "1 USD = 420.00 CUP", "Del 30 nov 2026", "82 %", "Por confirmar"]) expect(text).toContain(part)
    const rows = within(within(sheet).getByRole("table", { name: /Historial/ })).getAllByRole("row")
    expect(plain(rows[1])).toMatch(/1 dic 2026.*33,300\.00 CUP.*79\.29 USD/)
    expect(plain(rows[2])).toMatch(/10 nov 2026.*30,000\.00 CUP.*Sin tasa/)
    expect(within(sheet).queryByRole("button", { name: /Confirmar|Emparejar/ })).toBeNull()
  })

  it.each([
    ["cambia el vigente", { late: false, currentChanged: true }, /ha cambiado: ahora es 33,300\.00 CUP/],
    ["la fecha era anterior", { late: true, currentChanged: false }, /no ha cambiado.*fecha anterior.*queda en el historial/],
  ])("corregir el precio dice qué pasó: %s", async (_name, priceUpdate, message) => {
    actions.updateOffer.mockResolvedValue(ok({ ...DETAIL, priceUpdate }))
    const { sheet, onChanged } = await open()
    await press(within(sheet).getByRole("button", { name: "Poner otro precio" }))
    const dialog = await screen.findByRole("dialog", { name: "Poner otro precio" })
    type(within(dialog).getByLabelText("Precio"), "35000")
    type(within(dialog).getByLabelText(/Fecha/), "2026-12-02")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.updateOffer).toHaveBeenCalledWith("o1", { price: "35000", currency: "CUP", date: "2026-12-02" })
    expect((await screen.findByRole("status", { name: "Qué pasó con el precio" })).textContent!.replace(/\u00a0/g, " ")).toMatch(message)
    expect(onChanged).toHaveBeenCalled()
  })

  it("quien vende sale solo al pedirlo, con permiso", async () => {
    actions.readSeller.mockResolvedValue(ok({ offerId: "o1", sellerName: "Persona Inventada", phone: "+53 5000 0000" }))
    const { sheet } = await open()
    expect(actions.readSeller).not.toHaveBeenCalled()
    expect(within(sheet).getByText(/queda anotada en Auditoría/)).toBeTruthy()
    await press(within(sheet).getByRole("button", { name: "Ver quién vende" }))
    expect(within(sheet).getByText("+53 5000 0000")).toBeTruthy()
    await press(within(sheet).getByRole("button", { name: "Ocultar" }))
    expect(within(sheet).queryByText("+53 5000 0000")).toBeNull()
  })

  it("lleva a emparejar esa oferta", async () => {
    const { sheet } = await open()
    expect(within(sheet).getByRole("link", { name: "Emparejar" }).getAttribute("href")).toBe("/matching?offer=o1")
  })

  it("archivar se confirma; una archivada solo se puede recuperar", async () => {
    actions.archiveOffer.mockResolvedValue(ok({ ok: true }))
    actions.updateOffer.mockResolvedValue(ok({ ...DETAIL, priceUpdate: null }))
    show(<OffersScreen />)
    await press(await rowOf("Panel Demo 550 W"))
    await press(await screen.findByRole("button", { name: "Archivar" }))
    const dialog = await screen.findByRole("dialog", { name: /¿Archivar Panel Demo 550 W\?/ })
    expect(actions.archiveOffer).not.toHaveBeenCalled()
    actions.getOffer.mockResolvedValue(ok({ ...DETAIL, archivedAt: "2026-12-23T10:00:00.000Z" }))
    await press(within(dialog).getByRole("button", { name: "Archivar" }))
    expect(actions.archiveOffer).toHaveBeenCalledWith("o1")
    const recover = await screen.findByRole("button", { name: "Recuperar" })
    for (const name of ["Archivar", "Editar", "Poner otro precio", "Ver quién vende"]) expect(screen.queryByRole("button", { name })).toBeNull()
    await press(recover)
    expect(actions.updateOffer).toHaveBeenCalledWith("o1", { archived: false })
  })

  it("las archivadas se piden con su filtro", async () => {
    url.search = "archived=true"
    show(<OffersScreen />)
    await screen.findByText("Panel Demo 550 W")
    expect(actions.listOffers).toHaveBeenLastCalledWith(expect.objectContaining({ archived: "true" }))
  })

  it("sin permisos no hay botones que no vayan a funcionar", async () => {
    const { sheet } = await open(["ofertas.ver"])
    expect(within(sheet).queryByRole("link", { name: "Emparejar" })).toBeNull()
    expect(within(sheet).queryByRole("button", { name: /precio$|Editar|Ver quién/ })).toBeNull()
    expect(within(sheet).getByText(/permiso para ver contactos/)).toBeTruthy()
  })
})

describe("competencias", () => {
  it("la lista dice dónde venden y cómo va su lectura, y abre la ficha", async () => {
    show(<CompetitorsScreen />)
    const row = await rowOf("Tienda Demo")
    for (const text of ["La Habana", "Revolico", "Se lee con fallos"]) expect(within(row).getByText(text)).toBeTruthy()
    fireEvent.click(row)
    expect(router.push).toHaveBeenCalledWith("/competitors/c1")
  })

  it("alta: las listas van separadas por comas y avisa de los teléfonos", async () => {
    actions.createCompetitor.mockResolvedValue(ok(COMPETITOR))
    show(<CompetitorsScreen />)
    await press(await screen.findByRole("button", { name: "Nueva competencia" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(/se guardará como «\[teléfono\]»/)).toBeTruthy()
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(within(dialog).getByText("Campo obligatorio")).toBeTruthy()
    type(within(dialog).getByLabelText("Nombre"), "Otra tienda")
    type(within(dialog).getByLabelText("Dónde vende"), "Revolico, tienda")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.createCompetitor).toHaveBeenCalledWith({ name: "Otra tienda", website: null, province: null, channels: ["Revolico", "tienda"], categories: [], brands: [], payment: null, delivery: null, warranty: null })
    expect(router.push).toHaveBeenCalledWith("/competitors/c1")
  })

  const openData = async (permissions = TODO) => {
    show(<CompetitorDetail />, permissions)
    fireEvent.click(await screen.findByRole("tab", { name: "Datos" }))
    await screen.findByText("Efectivo")
  }

  it("contactos: ocultos hasta pedirlos, y dice que cada lectura queda anotada", async () => {
    actions.readContacts.mockResolvedValue(ok([CONTACT]))
    await openData()
    expect(screen.getByText(/1 contacto/)).toBeTruthy()
    expect(screen.getByText(/queda anotada en Auditoría/)).toBeTruthy()
    expect(actions.readContacts).not.toHaveBeenCalled()
    await press(screen.getByRole("button", { name: "Ver contactos" }))
    const list = screen.getByRole("list", { name: "Contactos" })
    expect(list.textContent).toContain("+53 5000 0000")
    expect(within(list).queryByRole("link")).toBeNull()
  })

  it("sin contactos.ver no se piden ni se ofrecen, pero quien edita puede añadir", async () => {
    await openData(EDITAR)
    expect(screen.queryByRole("button", { name: "Ver contactos" })).toBeNull()
    expect(screen.getByText(/permiso para ver contactos/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Añadir contacto" })).toBeTruthy()
  })

  it("sin las claves de cifrado lo dice y lo demás sigue ahí", async () => {
    actions.readContacts.mockResolvedValue(fail("No se pueden guardar ni ver contactos. Lo demás funciona.", "CONTACTS_NOT_CONFIGURED", 503))
    await openData()
    await press(screen.getByRole("button", { name: "Ver contactos" }))
    expect(screen.getByRole("alert").textContent).toContain("Lo demás funciona")
    expect(screen.getByText("Efectivo")).toBeTruthy()
  })

  it("editar un contacto envía solo lo que cambió, y vaciar un dato lo borra", async () => {
    actions.readContacts.mockResolvedValue(ok([CONTACT]))
    actions.updateContact.mockResolvedValue(ok({}))
    await openData()
    await press(screen.getByRole("button", { name: "Ver contactos" }))
    await press(screen.getByRole("button", { name: "Editar el contacto Persona Inventada" }))
    const dialog = await screen.findByRole("dialog")
    type(within(dialog).getByLabelText("Nombre"), "")
    type(within(dialog).getByLabelText("Correo"), "inventada@example.com")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.updateContact).toHaveBeenCalledWith("c1", "k1", { name: null, email: "inventada@example.com" })
  })

  it("los cambios se leen en español y sin contar lo que no cambió la persona", async () => {
    show(<CompetitorDetail />)
    fireEvent.click(await screen.findByRole("tab", { name: "Cambios" }))
    const list = await screen.findByRole("list", { name: "Cambios" })
    expect(list.textContent).toContain("Cambió los datos de una competencia")
    expect(list.textContent).toContain("Pago: — → Efectivo")
    expect(list.textContent).not.toMatch(/offerCount/)
  })

  it("sus ofertas van dentro de la ficha, sin otra cabecera, y las nuevas ya llevan su competencia", async () => {
    actions.createOffer.mockResolvedValue(ok(DETAIL))
    show(<CompetitorDetail />)
    await rowOf("Panel Demo 550 W")
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(actions.listOffers).toHaveBeenCalledWith({ page: 1, pageSize: 25, competitor: "c1" })
    await press(screen.getByRole("button", { name: "Nueva oferta" }))
    const dialog = await screen.findByRole("dialog")
    await pickOption("Dónde se vio", "Web de la tienda")
    type(within(dialog).getByLabelText("Producto"), "Batería Demo")
    await press(within(dialog).getByRole("button", { name: "Guardar" }))
    expect(actions.createOffer).toHaveBeenCalledWith(expect.objectContaining({ channelId: "h1", competitorId: "c1" }))
  })

  it("una archivada se puede recuperar y nada más", async () => {
    actions.getCompetitor.mockResolvedValue(ok({ ...COMPETITOR, archivedAt: "2026-12-21T00:00:00.000Z" }))
    actions.updateCompetitor.mockResolvedValue(ok(COMPETITOR))
    await openData()
    expect(screen.queryByRole("button", { name: /^(Editar|Archivar|Añadir)/ })).toBeNull()
    await press(screen.getByRole("button", { name: "Recuperar" }))
    expect(actions.updateCompetitor).toHaveBeenCalledWith("c1", { archived: false })
  })
})

describe("comparación de un producto", () => {
  const none = { requests: 0, unavailable: 0, withoutPrice: 0, withoutUsd: 0, dubious: 0 }
  const offer = (id: string, over: object = {}) => ({
    id, title: `Panel ${id}`, channel: "Web", condition: "Nuevo", confidence: "CONFIRMADO" as const, available: true, priceUsd: "100.0000", unitUsd: "0.181818", lastSeenAt: "2026-12-20T17:00:00.000Z", lastSeenOn: "2026-12-20",
    excluded: null, series: [{ date: "2026-12-01", amountUsd: "110.0000", unitUsd: "0.2" }, { date: "2026-12-20", amountUsd: "100.0000", unitUsd: "0.181818" }], ...over,
  })
  const DATA: ProductMarketData = {
    basis: "OFERTADO", truncated: false,
    product: { id: "m1", brand: "Demo", model: "SX-550", market: "energia", comparableQty: "550.0000", comparableUnit: "USD/W" },
    current: { offers: 2, sellers: 2, excluded: { ...none, dubious: 1, withoutUsd: 1 }, from: "2026-12-10", to: "2026-12-20", last: "100.0000", min: "90.0000", median: "95.0000", max: "100.0000", minUnit: "0.163636", medianUnit: "0.172727", maxUnit: "0.181818" },
    sellers: [
      { key: "c1", competitorId: "c1", name: "Tienda Demo", last: "100.0000", lastUnit: "0.181818", lastDate: "2026-12-20", offers: [offer("A"), offer("B", { confidence: "DUDOSO", priceUsd: "1.0000", excluded: "DUDOSA" })] },
      { key: "oferta:C", competitorId: null, name: null, last: "90.0000", lastUnit: "0.163636", lastDate: "2026-12-10", offers: [offer("C", { condition: "Usado", priceUsd: "90.0000" }), offer("D", { priceUsd: null, unitUsd: null, excluded: "SIN_USD", series: [] })] },
    ],
  }

  it("mínimo, mediana y máximo con su fecha, su medida y lo que quedó fuera", async () => {
    actions.getProductMarket.mockResolvedValue(ok(DATA))
    show(<ProductMarketPanel masterId="m1" />)
    const summary = plain((await screen.findByText("Lo que piden los demás")).closest("[data-slot=card]"))
    for (const part of ["Mínimo90.00 USD0.1636 USD/W", "Mediana95.00 USD", "Máximo100.00 USD", "2 vendedores", "10 dic 2026", "20 dic 2026", "2 anuncios quedaron fuera", "1 dudosa", "1 sin tasa para pasarla a USD", "nuevas y usadas"]) expect(summary).toContain(part)
    const dubious = plain(await rowOf("Panel B"))
    expect(dubious).toContain("Dudoso")
    expect(dubious).toContain("No cuenta: dudosa")
    expect(plain(await rowOf("Panel C"))).toMatch(/Usado/)
    expect(screen.getByRole("slider")).toBeTruthy()
    expect(document.body.textContent).toMatch(/ofrecid/)
  })

  it("si ninguna cuenta no inventa cifras", async () => {
    actions.getProductMarket.mockResolvedValue(
      ok({ ...DATA, current: { ...DATA.current, offers: 0, sellers: 0, excluded: { ...none, dubious: 1 }, from: null, to: null, last: null, min: null, median: null, max: null, minUnit: null, medianUnit: null, maxUnit: null }, sellers: [{ ...DATA.sellers[0], last: null, offers: [DATA.sellers[0].offers[1]] }] }),
    )
    show(<ProductMarketPanel masterId="m1" />)
    expect(await screen.findByText(/Ninguna oferta sirve ahora para comparar/)).toBeTruthy()
    expect(screen.queryByText("Mínimo")).toBeNull()
    expect(plain(await rowOf("Panel B"))).toContain("1.00 USD")
  })

  it("sin ofertas emparejadas lo dice", async () => {
    actions.getProductMarket.mockResolvedValue(ok({ ...DATA, current: { ...DATA.current, offers: 0, excluded: none, min: null, median: null, max: null }, sellers: [] }))
    show(<ProductMarketPanel masterId="m1" />)
    expect(await screen.findByText("Todavía no hay precios del mercado")).toBeTruthy()
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { replaceUrl, testUrl, useTestSearchParams } from "@/hooks/url.test-data"
import { absencesText, groupErrors } from "./collection-labels"
import { readRecipe } from "./recipe-reader"

const actions = vi.hoisted(() => Object.fromEntries(["listCollectionChannels", "getCollectionChannel", "updateCollectionChannel", "archiveCollectionChannel", "listRuns", "requestRun", "cancelRun"].map((n) => [n, vi.fn()])))
vi.mock("@/server-actions/collection", () => actions)
const recipes = vi.hoisted(() => ({ getReading: vi.fn(async () => ({ data: null, error: "Sin datos", status: 500 })) }))
vi.mock("@/server-actions/recipes", () => recipes)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => ({ channelId: "c1" }), useSearchParams: useTestSearchParams, usePathname: () => "/collection" }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}

const { ChannelsScreen } = await import("./channels-screen")
const { ChannelDetail } = await import("./channel-detail")
const { CompetitorHealth } = await import("./competitor-health")

const ok = <T,>(data: T) => ({ data, error: null })
const fail = (error: string, code: string, status = 409) => ({ data: null, error, code, status, fieldErrors: {}, details: {} })

const RECIPE = {
  version: 2,
  method: "html",
  entryUrls: ["https://demo.example/tienda"],
  categories: [{ name: "Paneles", url: "https://demo.example/paneles", categoryKey: "energia/paneles" }],
  pagination: { type: "next-link", path: "a.next" },
  item: { path: ".product", link: { from: "css", path: "a" }, detail: false },
  fields: { title: { from: "css", path: "h2.nombre" }, price: { from: "css", path: ".price" }, currency: { from: "constant", path: "USD" } },
  validation: { required: ["title", "price"], minItems: 12, priceRange: { min: "1", max: "9000.50" } },
  limits: { delayMs: 2500, maxPages: 40, maxMinutes: 20 },
}
const LAST = { id: "r1", status: "COMPLETADA", queued: false, startedAt: "2026-12-23T11:00:00.000Z", endedAt: "2026-12-23T11:05:00.000Z", itemsExtracted: 48, itemsWithoutPrice: 2 }
const CHANNEL = {
  id: "c1", name: "Tienda Demo", type: "COMPETIDOR", baseUrl: "https://demo.example", status: "ACTIVO", health: "DEGRADADO", competitorId: "k1", offerCount: 48,
  dailyHour: 6, method: "HTML", recipeVersion: 2, recipePending: false, nextRunAt: "2099-12-24T11:00:00.000Z", lastRun: LAST, lastSuccessAt: LAST.endedAt, archivedAt: null as string | null,
  recipe: { version: 2, json: RECIPE, approvedBy: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22", approvedAt: "2026-12-20T15:00:00.000Z" },
}
const MANUAL = { ...CHANNEL, id: "c2", name: "WhatsApp", type: "MANUAL", baseUrl: null, health: null, dailyHour: null, recipeVersion: null, nextRunAt: null, lastRun: null, competitorId: null, recipe: null }
const FAILED = {
  id: "r2", channel: { id: "c1", name: "Tienda Demo" }, status: "FALLIDA", queued: false, scheduledFor: "2026-12-22", requestedBy: null, startedAt: "2026-12-22T11:00:00.000Z", endedAt: "2026-12-22T11:01:00.000Z",
  recipeVersion: 2, pagesVisited: 3, itemsExtracted: 0, itemsWithoutPrice: 0,
  summary: { stopReason: "BLOCKED", complete: false, health: "ROTO", newOffers: 0, priceChanges: 0, absences: { counted: false, reason: "INCOMPLETE", absent: 0, retired: 0 } },
  errors: [{ code: "BLOCKED", message: "El sitio bloquea la lectura", url: "https://demo.example/paneles", status: 403 }],
}
const ALL = ["canales.ver", "canales.gestionar", "estrategias.ver", "ejecuciones.ver", "ejecuciones.lanzar"]
const show = (ui: React.ReactNode, permissions = ALL) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))

beforeEach(() => {
  testUrl.search = ""
  router.replace.mockImplementation(replaceUrl)
  actions.listCollectionChannels.mockResolvedValue(ok([CHANNEL, MANUAL]))
  actions.getCollectionChannel.mockResolvedValue(ok(CHANNEL))
  actions.listRuns.mockResolvedValue(ok({ items: [FAILED], total: 1, page: 1, pageSize: 25 }))
  actions.updateCollectionChannel.mockResolvedValue(ok(CHANNEL))
  actions.requestRun.mockResolvedValue(ok(FAILED))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe("lista de canales", () => {
  it("enseña salud, próxima y última lectura en hora de Cuba, y al principio solo los que se leen solos", async () => {
    show(<ChannelsScreen />)
    const row = (await screen.findByText("Tienda Demo")).closest("tr")!
    for (const text of ["Se lee con fallos", "24 dic 2099, 06:00", "23 dic 2026, 06:05", "Terminada", "48"]) expect(within(row).getByText(text)).toBeTruthy()
    expect(screen.queryByText("WhatsApp")).toBeNull()
    fireEvent.click(row)
    expect(router.push).toHaveBeenCalledWith("/collection/c1")
  })

  it("los anotados a mano salen al pedirlos", async () => {
    show(<ChannelsScreen />)
    await screen.findByText("Tienda Demo")
    await pickOption(/^Canales/, "Anotados a mano")
    expect(await screen.findByText("WhatsApp")).toBeTruthy()
    expect(screen.queryByText("Tienda Demo")).toBeNull()
  })

  it("un enlace abre solo las rotas en marcha, o las que esperan aprobación, que llevan a su muestra", async () => {
    const broken = { ...CHANNEL, id: "c3", name: "Rota", health: "ROTO" }
    actions.listCollectionChannels.mockResolvedValue(ok([CHANNEL, broken, { ...broken, id: "c4", name: "Rota en pausa", status: "PAUSADO" }, { ...CHANNEL, id: "c5", name: "Por aprobar", recipePending: true }]))
    testUrl.search = "health=ROTO&state=active"
    show(<ChannelsScreen />)
    expect(await screen.findByText("Rota")).toBeTruthy()
    for (const name of ["Rota en pausa", "Tienda Demo", "Por aprobar"]) expect(screen.queryByText(name)).toBeNull()
    act(() => void (testUrl.search = "state=pending"))
    fireEvent.click((await screen.findByText("Por aprobar")).closest("tr")!)
    expect(screen.queryByText("Rota")).toBeNull()
    expect(router.push).toHaveBeenCalledWith("/collection/c5?tab=recipe")
  })

  it("sin canales, sin permiso y con un fallo lo dice", async () => {
    actions.listCollectionChannels.mockResolvedValueOnce(ok([]))
    show(<ChannelsScreen />)
    expect(await screen.findByText(/Todavía no hay ninguna web que se lea sola/)).toBeTruthy()
    cleanup()
    actions.listCollectionChannels.mockResolvedValueOnce(fail("No", "FORBIDDEN", 403))
    show(<ChannelsScreen />)
    expect(await screen.findByText("No tienes permiso para ver esto")).toBeTruthy()
    cleanup()
    actions.listCollectionChannels.mockResolvedValueOnce(fail("Algo ha fallado", "INTERNAL_ERROR", 500))
    show(<ChannelsScreen />)
    expect(await screen.findByRole("button", { name: "Reintentar" })).toBeTruthy()
  })
})

describe("ficha de un canal", () => {
  it("leer ahora la pide; si la API no deja, dice por qué", async () => {
    show(<ChannelDetail />)
    await press(await screen.findByRole("button", { name: "Leer ahora" }))
    expect(actions.requestRun).toHaveBeenCalledWith("c1")
    expect(toast.success).toHaveBeenCalled()
    actions.requestRun.mockResolvedValueOnce(fail("Esa web ya bloqueó una lectura hoy. Prueba mañana.", "SITE_BLOCKED_TODAY"))
    await press(screen.getByRole("button", { name: "Leer ahora" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Esa web ya bloqueó una lectura hoy. Prueba mañana."))
  })

  it("con una lectura en marcha no se pide otra", async () => {
    actions.getCollectionChannel.mockResolvedValue(ok({ ...CHANNEL, lastRun: { ...LAST, status: "EN_CURSO", endedAt: null } }))
    show(<ChannelDetail />)
    expect(((await screen.findByRole("button", { name: "Ya se está leyendo" })) as HTMLButtonElement).disabled).toBe(true)
  })

  it("pausar se confirma; reanudar, no", async () => {
    show(<ChannelDetail />)
    await press(await screen.findByRole("button", { name: "Pausar" }))
    expect(actions.updateCollectionChannel).not.toHaveBeenCalled()
    actions.getCollectionChannel.mockResolvedValue(ok({ ...CHANNEL, status: "PAUSADO", nextRunAt: null }))
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: "Pausar" }))
    expect(actions.updateCollectionChannel).toHaveBeenCalledWith("c1", { status: "PAUSADO" })
    expect(screen.queryByRole("button", { name: "Leer ahora" })).toBeNull()
    await press(await screen.findByRole("button", { name: "Reanudar" }))
    expect(actions.updateCollectionChannel).toHaveBeenLastCalledWith("c1", { status: "ACTIVO" })
  })

  it("archivar se confirma; uno archivado solo se puede recuperar", async () => {
    actions.archiveCollectionChannel.mockResolvedValue(ok({ ok: true }))
    show(<ChannelDetail />)
    await press(await screen.findByRole("button", { name: "Archivar" }))
    const dialog = await screen.findByRole("dialog", { name: /¿Archivar Tienda Demo\?/ })
    expect(within(dialog).getByText(/la lectura se cancela/)).toBeTruthy()
    expect(actions.archiveCollectionChannel).not.toHaveBeenCalled()
    actions.getCollectionChannel.mockResolvedValue(ok({ ...CHANNEL, nextRunAt: null, archivedAt: "2026-12-23T10:00:00.000Z" }))
    await press(within(dialog).getByRole("button", { name: "Archivar" }))
    expect(actions.archiveCollectionChannel).toHaveBeenCalledWith("c1")
    const recover = await screen.findByRole("button", { name: "Recuperar" })
    for (const name of ["Archivar", "Pausar", "Leer ahora", "Cambiar la hora"]) expect(screen.queryByRole("button", { name })).toBeNull()
    await press(recover)
    expect(actions.updateCollectionChannel).toHaveBeenCalledWith("c1", { archived: false })
  })

  it("los archivados se piden con su filtro", async () => {
    testUrl.search = "archived=true"
    show(<ChannelsScreen />)
    await screen.findByText("Tienda Demo")
    expect(actions.listCollectionChannels).toHaveBeenLastCalledWith(true)
  })

  it("con canales.ver solo se mira", async () => {
    show(<ChannelDetail />, ["canales.ver"])
    await screen.findByRole("heading", { level: 1, name: "Tienda Demo" })
    expect(screen.queryByRole("button", { name: /Leer ahora|Pausar|Cambiar la hora/ })).toBeNull()
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Resumen"])
    expect(actions.listRuns).not.toHaveBeenCalled()
  })

  it("una lectura fallida explica qué pasó, sin códigos", async () => {
    show(<ChannelDetail />)
    await press(await screen.findByRole("tab", { name: "Lecturas" }))
    await press((await screen.findByText("El sitio bloquea la lectura")).closest("tr")!)
    const dialog = await screen.findByRole("dialog")
    for (const text of [/El sitio bloquea la lectura \(403\)/, /se vuelve a probar mañana/, /La web no dejó seguir leyendo/, /lo que falta no cuenta como agotado/]) expect(within(dialog).getByText(text)).toBeTruthy()
    expect(dialog.textContent).not.toMatch(/BLOCKED|INCOMPLETE|FALLIDA/)
  })

  it("la receta se lee en palabras; el JSON solo al pedirlo", async () => {
    const { container } = show(<ChannelDetail />)
    await press(await screen.findByRole("tab", { name: "Cómo se lee" }))
    for (const text of [/lo que se ve en sus páginas/, /siempre «USD»/, /página siguiente hasta que no hay más/, "2.5 segundos", "40 páginas o 20 minutos", "12 o más"]) expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.getByRole("link", { name: /Paneles/ }).getAttribute("href")).toBe("https://demo.example/paneles")
    expect(container.textContent).not.toMatch(/h2\.nombre|entryUrls|3f0c8a8e/)
    await press(screen.getByRole("button", { name: "Ver detalle técnico" }))
    expect(screen.getByLabelText("Receta en JSON").textContent).toContain("h2.nombre")
  })
})

describe("bloque para la ficha de una competencia", () => {
  it("solo sus canales, y nada sin permiso", async () => {
    actions.listCollectionChannels.mockResolvedValue(ok([CHANNEL, { ...CHANNEL, id: "c9", name: "Otra", competitorId: "k9" }]))
    show(<CompetitorHealth competitorId="k1" />)
    expect((await screen.findByRole("link", { name: "Tienda Demo" })).getAttribute("href")).toBe("/collection/c1")
    expect(screen.queryByText("Otra")).toBeNull()
    cleanup()
    actions.listCollectionChannels.mockClear()
    const { container } = show(<CompetitorHealth competitorId="k1" />, ["competidores.ver"])
    expect(container.textContent).toBe("")
    expect(actions.listCollectionChannels).not.toHaveBeenCalled()
  })
})

describe("textos", () => {
  it("los fallos iguales salen juntos, con las páginas sin repetir", () => {
    const http = (url: string, status: number) => ({ code: "HTTP", message: "La página respondió con un error", url, status })
    const groups = groupErrors([http("https://demo.example/a", 404), http("https://demo.example/b", 404), http("https://demo.example/a", 404), http("https://demo.example/c", 503)])
    expect(groups.map((g) => [g.message, g.count, g.urls.length])).toEqual([["La página respondió con un error (404)", 3, 2], ["La página respondió con un error (503)", 1, 1]])
    expect(groups[0].hint).not.toBe(groups[1].hint)
  })

  it("un código desconocido no se enseña", () => {
    expect(groupErrors([{ code: "NUEVO", message: "Texto de la API", url: null }])[0]).toMatchObject({ message: "Texto de la API", hint: null })
    expect(absencesText({ counted: false, reason: "NUEVO", absent: 0, retired: 0 })).not.toContain("NUEVO")
  })

  it.each([null, "texto", [], {}, { ...RECIPE, method: "otro" }, { ...RECIPE, entryUrls: [], categories: [] }, { ...RECIPE, fields: null }])("una receta que no se entiende no se explica a medias (%#)", (json) => {
    expect(readRecipe(json)).toBeNull()
  })
})

describe("agregar una web desde Recogida", () => {
  it("el botón sale solo con los permisos del alta", async () => {
    show(<ChannelsScreen />, [...ALL, "competidores.editar"])
    expect(await screen.findByRole("button", { name: "Agregar competencia con su web" })).toBeTruthy()
    cleanup()
    show(<ChannelsScreen />, ["canales.ver"])
    await screen.findByText("Tienda Demo")
    expect(screen.queryByRole("button", { name: "Agregar competencia con su web" })).toBeNull()
  })
})

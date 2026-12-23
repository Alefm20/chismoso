import { act, cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { CollectionChannel } from "@/lib/api/collection-types"
import type { SummaryPriceChange } from "@/lib/api/summary-types"

const listCollectionChannels = vi.hoisted(() => vi.fn())
vi.mock("@/server-actions/collection", () => ({ listCollectionChannels }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

const { AttentionPanel, PriceChanges, RecentActivity } = await import("./summary-sections")
const { CollectionStatus, collectionState } = await import("./collection-status")

const show = (ui: React.ReactNode, ...permissions: string[]) => act(async () => void render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>))
const link = (name: string | RegExp) => screen.queryByRole("link", { name })?.getAttribute("href")

const change = (over: Partial<SummaryPriceChange> = {}): SummaryPriceChange => ({
  offerId: "o1", offerTitle: "Panel PX-590", competitor: { id: "k1", name: "Tienda Demo" }, product: { id: "p1", name: "Panel 590 W" },
  before: { amount: "130.0000", currency: "USD" }, after: { amount: "125.0000", currency: "USD" }, changePct: -3.8, date: "2026-12-22", ...over,
})
const channel = (id: string, over: Partial<CollectionChannel> = {}): CollectionChannel => ({
  id, name: `Web ${id}`, type: "COMPETIDOR", baseUrl: "https://demo.example", status: "ACTIVO", health: "OK", competitorId: null, offerCount: 1, dailyHour: 6,
  method: "HTML", recipeVersion: 1, recipePending: false, nextRunAt: "2099-01-02T11:00:00Z", lastRun: null, lastSuccessAt: null, archivedAt: null, ...over,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("Resumen", () => {
  it("lo que se decide va antes que lo que conviene saber", async () => {
    await show(<AttentionPanel attention={[{ key: "broken_channels", count: 1, severity: "error" }, { key: "pending_matches", count: 12, severity: "info" }]} />, "ofertas.editar", "canales.ver")
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Espera tu decisión", "Conviene que lo sepas"])
    expect(link(/12 ofertas esperan/)).toBe("/matching")
    expect(link(/1 web no se puede leer/)).toBe("/collection?health=ROTO&state=active")
  })

  it("un cambio de precio lleva a su oferta y a su producto, con el antes y el después", async () => {
    await show(<PriceChanges period={7} changes={{ total: 14, ours: 1, items: [change()] }} />, "ofertas.ver", "catalogo.ver")
    expect(link("Panel PX-590")).toBe("/offers?offer=o1")
    expect(link("Panel 590 W")).toBe("/products/p1")
    expect(screen.getByText(/130\.00/)).toBeTruthy()
    expect(screen.getByText(/−3\.8/)).toBeTruthy()
    expect(link(/14 cambios/)).toBe("/offers?changed=7")
  })

  it("sin permiso para ver ofertas no se pinta; sin el de productos, el nombre va sin enlace", async () => {
    await show(<PriceChanges period={7} changes={null} />)
    expect(screen.queryByText(/Precios que cambiaron/)).toBeNull()
    cleanup()
    await show(<PriceChanges period={7} changes={{ total: 1, ours: 1, items: [change({ changePct: null, competitor: null })] }} />, "ofertas.ver")
    expect(screen.getByText(/Panel 590 W/)).toBeTruthy()
    expect(link("Panel 590 W")).toBeUndefined()
  })

  it("la actividad enlaza a su pantalla solo si se puede abrir", async () => {
    const row = { id: "a", action: "agent_run.failed", actorType: "AGENT" as const, actorId: null, entityType: "AgentRun", entityId: "r1", subject: "Vigilar", detail: null, occurredAt: "2026-12-23T11:00:00Z" }
    await show(<RecentActivity activity={[row]} myId="ana" now="2026-12-23T12:00:00Z" />, "ia.usar")
    expect(link("Ejecución fallida: Vigilar")).toBe("/agent?tab=runs&run=r1")
    expect(screen.getByText("hace 1 hora")).toBeTruthy()
    cleanup()
    await show(<RecentActivity activity={[row]} myId="ana" now="2026-12-23T12:00:00Z" />)
    expect(link(/Ejecución fallida/)).toBeUndefined()
  })
})

describe("estado de la recogida", () => {
  it("cuenta por salud, sin los anotados a mano, y las pausadas aparte", () => {
    const state = collectionState([channel("a"), channel("b", { health: "ROTO" }), channel("c", { health: "ROTO", status: "PAUSADO" }), channel("d", { type: "MANUAL" })])
    expect(state.counts.map((c) => c.text)).toEqual(["1 web no se puede leer", "1 web se lee bien", "1 web en pausa"])
    expect(state.counts[2].href).toBe("/collection?state=paused")
    expect(state.problems.map((c) => c.id)).toEqual(["b"])
  })

  it("enseña las que fallan con su motivo y su enlace", async () => {
    listCollectionChannels.mockResolvedValue({ data: [channel("a"), channel("b", { health: "ROTO" })], error: null })
    await show(<CollectionStatus problems={[{ id: "b", name: "Web b", health: "ROTO", lastRun: { id: "r", status: "FALLIDA", endedAt: null, reason: "El sitio bloquea la lectura" } }]} />, "canales.ver")
    const list = within(screen.getByRole("list", { name: "Webs con problemas" }))
    expect(list.getByRole("link", { name: "Web b" }).getAttribute("href")).toBe("/collection/b")
    expect(list.getByText("El sitio bloquea la lectura")).toBeTruthy()
  })

  it("sin canales.ver ni pregunta; si falla, lo dice con su propio reintento", async () => {
    await show(<CollectionStatus />)
    expect(listCollectionChannels).not.toHaveBeenCalled()
    cleanup()
    listCollectionChannels.mockResolvedValue({ data: null, error: "Sin conexión", status: 0, code: null, fieldErrors: {}, details: {} })
    await show(<CollectionStatus />, "canales.ver")
    expect(screen.getByRole("alert").textContent).toContain("No se pudo cargar la recogida")
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy()
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { RecipeTest, RecipeVersion, SampleItem } from "@/lib/api/recipe-types"

const actions = vi.hoisted(() => Object.fromEntries(["checkWeb", "createReadingChannel", "getReading", "getVersionRecipe", "testVersion", "approveVersion", "restoreVersion"].map((n) => [n, vi.fn()])))
vi.mock("@/server-actions/recipes", () => actions)
const market = vi.hoisted(() => ({ createCompetitor: vi.fn() }))
vi.mock("@/server-actions/market", () => market)
const assistant = vi.hoisted(() => ({ running: false, enabled: true, error: null, setOpen: vi.fn(), start: vi.fn(async () => true) }))
vi.mock("@/components/assistant/state/assistant-provider", () => ({ useOptionalAssistant: () => assistant }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })

const { AddCompetitorFlow } = await import("./add-competitor-flow")
const { RecipeVersions } = await import("./recipe-versions")

const ok = <T,>(data: T) => ({ data, error: null })
const item = (n: number, over: Partial<SampleItem> = {}): SampleItem => ({ url: `https://demo.example/p/${n}`, title: `Panel ${n}`, price: "10.00", currency: "USD", sku: null, brand: null, available: true, category: null, problems: [], ...over })
const sampleTest = (sample: SampleItem[], over: Partial<RecipeTest> = {}): RecipeTest => ({
  id: "t1", createdAt: "2026-12-23T12:00:00.000Z", passed: true, problems: [], errors: [], sample, found: sample.length, withTitle: sample.length, withPrice: sample.length, withErrors: 0, skipped: 0, pagesRead: 2, stopReason: "COMPLETED", complete: true, seconds: 9, ...over,
})
const GOOD = sampleTest([1, 2, 3, 4, 5].map((n) => item(n)))
const version = (n: number, over: Partial<RecipeVersion> = {}): RecipeVersion => ({
  id: `s${n}`, channel: { id: "h1", name: "Tienda Demo" }, version: n, status: "PROPUESTA", isActive: false, createdBy: "AGENTE", reason: null, parentVersion: null, createdAt: "2026-12-23T12:00:00.000Z", approvedBy: null, approvedAt: null,
  canApprove: true, canRestore: false, testing: null, testError: null, lastTest: GOOD, ...over,
})
const CHANNEL = { id: "h1", name: "Tienda Demo", baseUrl: "https://demo.example/", status: "BORRADOR", health: null, dailyHour: 7 }
const reading = (...versions: RecipeVersion[]) => actions.getReading.mockResolvedValue(ok({ channel: CHANNEL, versions }))

const VER = ["canales.ver", "estrategias.ver"]
const TODO = [...VER, "canales.gestionar", "estrategias.aprobar", "competidores.editar", "ia.usar"]
const show = (ui: React.ReactNode, permissions = TODO) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  assistant.running = false
  assistant.start.mockResolvedValue(true)
  actions.checkWeb.mockResolvedValue(ok({ host: "demo.example", title: "Tienda Demo", hasPrices: true }))
  actions.createReadingChannel.mockResolvedValue(ok(CHANNEL))
  actions.approveVersion.mockResolvedValue(ok(version(1, { isActive: true })))
  market.createCompetitor.mockResolvedValue(ok({ id: "c1" }))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe("agregar una competencia con su web", () => {
  const onAdded = vi.fn()
  async function fill(permissions = TODO) {
    show(<AddCompetitorFlow trigger={<button>Abrir</button>} onAdded={onAdded} />, permissions)
    await press(screen.getByText("Abrir"))
    type("Nombre", "Tienda Demo")
    type("Web", "https://demo.example/")
  }
  const send = () => press(screen.getByRole("button", { name: "Agregar" }))

  it("crea la competencia y su canal, y encarga la receta sin pedir que se active", async () => {
    await fill()
    type("Qué te interesa de lo que vende", "paneles, inversores")
    await send()
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ competitorId: "c1", channel: CHANNEL }))
    expect(market.createCompetitor).toHaveBeenCalledWith({ name: "Tienda Demo", website: "https://demo.example/", categories: ["paneles", "inversores"] })
    expect(actions.createReadingChannel).toHaveBeenCalledWith({ url: "https://demo.example/", name: "Tienda Demo", competitorId: "c1", dailyHour: 6 })
    const [scope, message] = assistant.start.mock.calls[0] as unknown as [string, string]
    expect(scope).toBe("collection")
    expect(message).toContain("canal h1")
    expect(message).toMatch(/No la actives/)
    expect(actions.approveVersion).not.toHaveBeenCalled()
  })

  it("si la web bloquea o no lo permite se dice, no se crea nada y no se vuelve a intentar", async () => {
    actions.checkWeb.mockResolvedValue({ data: null, error: "Esta web bloquea la lectura automática", code: "BLOCKED", status: 422 })
    await fill()
    await act(async () => void fireEvent.blur(screen.getByLabelText("Web")))
    await send()
    await send()
    expect(await screen.findByText("Esta web bloquea la lectura automática")).toBeTruthy()
    expect(actions.checkWeb).toHaveBeenCalledTimes(1)
    expect(market.createCompetitor).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toMatch(/proxy|navegador|de otra forma/i)
  })

  it("si falla el canal, al repetir no se duplica la competencia", async () => {
    actions.createReadingChannel.mockResolvedValueOnce({ data: null, error: "Algo ha fallado", code: null, status: 500 })
    await fill()
    await send()
    expect(await screen.findByText(/La competencia sí se ha creado/)).toBeTruthy()
    await send()
    await waitFor(() => expect(onAdded).toHaveBeenCalled())
    expect(market.createCompetitor).toHaveBeenCalledTimes(1)
  })

  it("sin permiso para gestionar canales no sale", () => {
    show(<AddCompetitorFlow trigger={<button>Abrir</button>} onAdded={onAdded} />, [...VER, "competidores.editar"])
    expect(screen.queryByText("Abrir")).toBeNull()
  })
})

describe("la muestra y su aprobación", () => {
  it("se aprueba la prueba que se está viendo, con su hora", async () => {
    reading(version(1))
    show(<RecipeVersions channelId="h1" />)
    expect(await screen.findByText("Panel 1")).toBeTruthy()
    await press(screen.getByRole("button", { name: "Aprobar" }))
    expect(actions.approveVersion).not.toHaveBeenCalled()
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: "Aprobar" }))
    expect(actions.approveVersion).toHaveBeenCalledWith("s1", "t1", 7)
  })

  it("quien no puede aprobar no ve el botón y sabe quién puede", async () => {
    reading(version(1))
    show(<RecipeVersions channelId="h1" />, VER)
    expect(await screen.findByText(/rol Dueño/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Aprobar" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Probar/ })).toBeNull()
  })

  it("con precios que faltan en más del 10 % explica el fallo y no deja aprobar, aunque la API lo permita", async () => {
    reading(version(1, { lastTest: sampleTest([item(1, { price: null, problems: [{ field: "price", code: "AMBIGUOUS" }] }), item(2), item(3)]) }))
    show(<RecipeVersions channelId="h1" />)
    expect(await screen.findByText("Todavía no se puede aprobar")).toBeTruthy()
    expect(screen.getByRole("list", { name: "Fallos por campo" }).textContent).toMatch(/Precio: falla en 1 de 3.*punto o la coma/)
    expect(screen.queryByRole("button", { name: "Aprobar" })).toBeNull()
  })

  it("mientras se prueba no se puede aprobar", async () => {
    reading(version(1, { testing: "EN_CURSO" }))
    show(<RecipeVersions channelId="h1" />)
    expect(await screen.findByText(/Leyendo unos cuantos productos/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Aprobar" })).toBeNull()
  })

  it("una web que bloquea lo dice y no ofrece insistir", async () => {
    reading(version(1, { status: "BORRADOR", canApprove: false, lastTest: sampleTest([], { passed: false, stopReason: "BLOCKED", problems: ["Bloqueada"] }) }))
    show(<RecipeVersions channelId="h1" />)
    expect(await screen.findByText(/no permite la lectura automática o la bloquea/)).toBeTruthy()
    for (const name of [/Aprobar/, /Probar/, /asistente/]) expect(screen.queryByRole("button", { name })).toBeNull()
  })

  it("al reparar compara con la versión en uso, y se puede volver a una anterior", async () => {
    reading(
      version(3, { lastTest: sampleTest([item(1, { price: "12.00" }), item(2)], { id: "t3" }) }),
      version(2, { status: "APROBADA", isActive: true, canApprove: false, approvedAt: "2026-12-20T12:00:00.000Z" }),
      version(1, { status: "RETIRADA", canApprove: false, canRestore: true, approvedAt: "2026-12-10T12:00:00.000Z" }),
    )
    actions.restoreVersion.mockResolvedValue(ok(version(1)))
    show(<RecipeVersions channelId="h1" />)
    const compared = (await screen.findByRole("region", { name: /Comparación/ })).textContent!.replace(/\u00a0/g, " ")
    expect(compared).toMatch(/Panel 1.*10\.00 USD.*12\.00 USD/)
    await press(screen.getByRole("button", { name: "Volver a la versión 1" }))
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: "Volver a esta" }))
    expect(actions.restoreVersion).toHaveBeenCalledWith("s1")
  })
})

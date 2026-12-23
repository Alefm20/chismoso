import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SearchForm } from "./search-form"
import { commonTriggers } from "./labels"
import type { JobSource } from "@/lib/api/search-types"

const createSearch = vi.fn()
vi.mock("@/server-actions/search", () => ({
  createSearch: (...args: unknown[]) => createSearch(...args),
  updateSearch: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function source(overrides: Partial<JobSource>): JobSource {
  return {
    id: "s",
    name: "Fuente",
    path: "PORTAL",
    access: "API",
    baseUrl: null,
    enabled: true,
    termsNotes: null,
    allowedTriggers: ["MANUAL", "AGENT", "SCHEDULED"],
    executor: "WORKER",
    createdAt: "2026-11-22T00:00:00Z",
    health: "READY",
    lastCheckedAt: null,
    lastError: null,
    purposes: ["JOBS"],
    ...overrides,
  }
}

// Base UI renderiza el control visible y un input oculto con la misma
// etiqueta: el primero es el que usa la persona.
const box = (name: string | RegExp) => screen.getAllByRole("checkbox", { name })[0]
const radio = (name: string | RegExp) => screen.getAllByRole("radio", { name })[0]

const sources = [
  source({ id: "remoteok", name: "RemoteOK" }),
  source({ id: "adzuna", name: "Adzuna" }),
  source({ id: "manual", name: "Portal manual", allowedTriggers: ["MANUAL", "AGENT"] }),
  source({ id: "off", name: "Portal apagado", enabled: false }),
  source({
    id: "osm",
    name: "OpenStreetMap",
    path: "OSM",
    allowedTriggers: ["MANUAL", "AGENT"],
    purposes: ["CLIENTS", "EMPLOYERS"],
  }),
]

describe("commonTriggers", () => {
  it("devuelve solo los activadores que admiten todas las fuentes", () => {
    expect(commonTriggers([sources[0], sources[2]])).toEqual(["MANUAL", "AGENT"])
    expect(commonTriggers([sources[0], sources[1]])).toEqual(["MANUAL", "AGENT", "SCHEDULED"])
    expect(commonTriggers([])).toEqual([])
  })
})

describe("SearchForm (nueva búsqueda)", () => {
  beforeEach(() => createSearch.mockReset())
  afterEach(cleanup)

  it("solo ofrece fuentes habilitadas de la vía elegida", () => {
    render(<SearchForm sources={sources} onDone={vi.fn()} />)
    expect(box("RemoteOK")).toBeTruthy()
    expect((screen.queryAllByRole("checkbox", { name: "Portal apagado" })[0] ?? null)).toBeNull()
    expect((screen.queryAllByRole("checkbox", { name: "OpenStreetMap" })[0] ?? null)).toBeNull()
  })

  it("bloquea Programado si alguna fuente elegida no lo admite", () => {
    render(<SearchForm sources={sources} onDone={vi.fn()} />)
    fireEvent.click(box("RemoteOK"))
    const scheduled = box(/Programado/)
    expect(scheduled.getAttribute("aria-disabled") ?? scheduled.hasAttribute("disabled")).toBeFalsy()

    fireEvent.click(box("Portal manual"))
    const blocked = box(/Programado/)
    expect(blocked.hasAttribute("disabled") || blocked.getAttribute("aria-disabled") === "true").toBe(true)
    expect(screen.getByText(/Portal manual no admite/)).toBeTruthy()
  })

  it("exige frecuencia al marcar Programado y la envía", async () => {
    createSearch.mockResolvedValue({ data: { id: "d1", launched: true }, error: null })
    const onDone = vi.fn()
    render(<SearchForm sources={sources} onDone={onDone} />)
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "TS remoto" } })
    fireEvent.click(box("RemoteOK"))
    fireEvent.change(screen.getByLabelText("Términos"), { target: { value: "typescript, node" } })
    fireEvent.click(box(/Programado/))

    const launch = screen.getByRole("button", { name: "Guardar y lanzar ahora" })
    expect(launch.hasAttribute("disabled")).toBe(true)

    fireEvent.click(radio("Diario"))
    fireEvent.click(screen.getByRole("button", { name: "Guardar y lanzar ahora" }))

    await waitFor(() => expect(createSearch).toHaveBeenCalled())
    expect(createSearch.mock.calls[0][0]).toMatchObject({
      name: "TS remoto",
      path: "PORTAL",
      sourceIds: ["remoteok"],
      terms: ["typescript", "node"],
      triggers: ["MANUAL", "AGENT", "SCHEDULED"],
      frequency: "DAILY",
      purpose: "JOBS",
      launchNow: true,
    })
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it("muestra el error de la API sin cerrar el modal", async () => {
    createSearch.mockResolvedValue({ data: null, error: "la fuente «RemoteOK» está desactivada" })
    const onDone = vi.fn()
    render(<SearchForm sources={sources} onDone={onDone} />)
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "X" } })
    fireEvent.click(box("RemoteOK"))
    fireEvent.click(screen.getByRole("button", { name: "Guardar y lanzar ahora" }))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/desactivada/))
    expect(onDone).not.toHaveBeenCalled()
  })

  it("el objetivo filtra las fuentes y se envía con la búsqueda", async () => {
    createSearch.mockResolvedValue({ data: { id: "d2", launched: true }, error: null })
    render(<SearchForm sources={sources} onDone={vi.fn()} />)
    expect(screen.queryAllByRole("checkbox", { name: "OpenStreetMap" })[0] ?? null).toBeNull()

    fireEvent.click(radio("Clientes"))
    expect(box("OpenStreetMap")).toBeTruthy()
    expect(screen.queryAllByRole("checkbox", { name: "RemoteOK" })[0] ?? null).toBeNull()

    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Dentistas" } })
    fireEvent.click(box("OpenStreetMap"))
    fireEvent.click(screen.getByRole("button", { name: "Guardar y lanzar ahora" }))
    await waitFor(() => expect(createSearch).toHaveBeenCalled())
    expect(createSearch.mock.calls[0][0]).toMatchObject({ path: "OSM", purpose: "CLIENTS", sourceIds: ["osm"] })
  })
})

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PlansTab } from "./plans-tab"
import { samplePlan, sampleSteps } from "@/components/assistant/plans/plan-fixtures"

vi.mock("@/components/assistant/plans/plan-graph-dialog", () => ({
  PlanGraphDialog: ({ planId, open }: { planId: string; open: boolean }) => (open ? <div>grafo {planId}</div> : null),
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const list = (items = [samplePlan({ status: "RUNNING", claudeCalls: 4 }, sampleSteps(["DONE", "RUNNING", "PENDING", "PENDING"]))], total = items.length) =>
  Response.json({ items, total, limit: 10, offset: 0 })

describe("PlansTab", () => {
  it("muestra skeleton y luego la fila con estado, pasos y consumo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => list()))
    render(<PlansTab />)
    expect(screen.getByRole("status", { name: "Cargando planes" })).toBeTruthy()
    expect(await screen.findByText("Buscar empleadores de NestJS en Valencia")).toBeTruthy()
    expect(screen.getByText("En marcha")).toBeTruthy()
    expect(screen.getByText("1/4")).toBeTruthy()
    expect(screen.getByText(/4\/12 llamadas/)).toBeTruthy()
  })

  it("la fila abre el grafo del plan", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => list()))
    render(<PlansTab />)
    fireEvent.click(await screen.findByRole("button", { name: /Buscar empleadores/ }))
    expect(screen.getByText(/^grafo /)).toBeTruthy()
  })

  it("vacío: muestra el estado vacío según el filtro", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => list([], 0)))
    render(<PlansTab />)
    expect(await screen.findByText("No hay planes en marcha ahora mismo.")).toBeTruthy()
  })

  it("error: avisa y permite reintentar", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>()
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 502 }))
    fetchMock.mockResolvedValue(list())
    vi.stubGlobal("fetch", fetchMock)
    render(<PlansTab />)
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudieron cargar los planes.")
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("Buscar empleadores de NestJS en Valencia")).toBeTruthy()
  })

  it("los filtros piden active=true, todos y status=NEEDS_ATTENTION", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => list())
    vi.stubGlobal("fetch", fetchMock)
    render(<PlansTab />)
    await screen.findByText("Buscar empleadores de NestJS en Valencia")
    expect(fetchMock.mock.calls[0][0]).toBe("/api/agent-plans?active=true&limit=10&offset=0")
    fireEvent.click(screen.getByRole("button", { name: "Todos" }))
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/agent-plans?limit=10&offset=0"))
    fireEvent.click(screen.getByRole("button", { name: "Requieren atención" }))
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/agent-plans?status=NEEDS_ATTENTION&limit=10&offset=0"))
    expect(screen.getByRole("button", { name: "Requieren atención" }).getAttribute("aria-pressed")).toBe("true")
  })

  it("pagina con Siguiente usando offset", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => list([samplePlan({ status: "DONE" })], 25))
    vi.stubGlobal("fetch", fetchMock)
    render(<PlansTab />)
    await screen.findByText("1-10 de 25")
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }))
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)![0]).toContain("offset=10"))
  })
})

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { KnowledgeNeighbors } from "@/lib/api/knowledge-types"
import { summary, ID_A, ID_B } from "./fixtures.test-data"

const getKnowledgeNeighbors = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  getKnowledgeNeighbors: (...args: unknown[]) => getKnowledgeNeighbors(...args),
}))

const { NodeGraph } = await import("./node-graph")

beforeAll(() => {
  // React Flow mide el contenedor con ResizeObserver, que jsdom no tiene.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const neighbors = (over: Partial<KnowledgeNeighbors> = {}): KnowledgeNeighbors => ({
  center: ID_B,
  nodes: [
    { ...summary({ id: ID_B, label: "Solar Demo", type: "COMPETITOR" }), depth: 0, x: 0, y: 0 },
    { ...summary({ id: ID_A, status: "PENDING" }), depth: 1, x: 200, y: 0 },
  ],
  edges: [{ id: "e1", fromId: ID_B, toId: ID_A, relation: "SELLS", status: "CONFIRMED" }],
  truncated: false,
  ...over,
})

const phone = (is: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: is && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))

describe("NodeGraph", () => {
  it("dibuja los datos con su tipo y estado, y abre el que se pulsa", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    const onSelect = vi.fn()
    render(<NodeGraph nodeId={ID_B} onSelect={onSelect} />)
    await waitFor(() => expect(getKnowledgeNeighbors).toHaveBeenCalledWith(ID_B, 1, false))
    // jsdom no mide los nodos (React Flow los deja con visibility:hidden
    // hasta medirlos) y *ByRole es muy lento en ese árbol: se usa el aria-label.
    const panel = await screen.findByLabelText("Panel 550 W, Producto, Por confirmar")
    expect(panel.tagName).toBe("BUTTON")
    expect(screen.getByLabelText("Solar Demo, Competencia, Confirmado").getAttribute("aria-current")).toBe("true")
    expect(document.querySelectorAll(".react-flow__node")).toHaveLength(2)
    fireEvent.click(panel)
    expect(onSelect).toHaveBeenCalledWith(ID_A)
  })

  it("los controles del esquema se llaman en español", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    for (const name of ["Acercar", "Alejar", "Ver todo"]) expect((await screen.findByLabelText(name)).tagName).toBe("BUTTON")
  })

  it("la lista dice lo mismo que el esquema y también abre cada dato", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    const onSelect = vi.fn()
    render(<NodeGraph nodeId={ID_B} onSelect={onSelect} />)
    fireEvent.click(await screen.findByRole("tab", { name: "Lista" }))
    const list = await screen.findByRole("list", { name: "Relaciones" })
    expect(within(list).getByRole("listitem").textContent).toBe("Solar Demo vende Panel 550 W")
    fireEvent.click(within(list).getByRole("button", { name: "Panel 550 W" }))
    expect(onSelect).toHaveBeenCalledWith(ID_A)
  })

  it("en el móvil se abre la lista", async () => {
    phone(true)
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    expect(await screen.findByRole("list", { name: "Relaciones" })).toBeTruthy()
    expect(document.querySelector(".react-flow")).toBeNull()
    vi.unstubAllGlobals()
  })

  it("sin relaciones, lo dice", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors({ edges: [], nodes: [neighbors().nodes[0]] }), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    expect(await screen.findByText("Todavía no se relaciona con nada")).toBeTruthy()
  })

  it("amplía a las relaciones de los relacionados y enseña lo rechazado", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    await screen.findByLabelText("Panel 550 W, Producto, Por confirmar")
    fireEvent.click(screen.getByRole("radio", { name: "También las de sus relacionados" }))
    await waitFor(() => expect(getKnowledgeNeighbors).toHaveBeenLastCalledWith(ID_B, 2, false))
    fireEvent.click(screen.getByRole("switch", { name: "Enseñar lo rechazado" }))
    await waitFor(() => expect(getKnowledgeNeighbors).toHaveBeenLastCalledWith(ID_B, 2, true))
  })

  it("avisa si no cabe todo", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors({ truncated: true }), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    expect(await screen.findByText(/más cercanos/)).toBeTruthy()
  })

  it("dice el error y deja reintentar", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: null, error: "sin red" })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    expect((await screen.findByRole("alert")).textContent).toContain("sin red")
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy()
  })
})

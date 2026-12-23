import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
    { ...summary({ id: ID_B, label: "Acme Corp", type: "Company" }), depth: 0, x: 0, y: 0 },
    { ...summary({ id: ID_A, label: "TypeScript", status: "PENDING" }), depth: 1, x: 200, y: 0 },
  ],
  edges: [{ id: "e1", fromId: ID_B, toId: ID_A, relation: "USES_TECHNOLOGY", status: "CONFIRMED" }],
  truncated: false,
  ...over,
})

describe("NodeGraph", () => {
  it("dibuja los nodos del contrato con su tipo y estado y selecciona al pulsar", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    const onSelect = vi.fn()
    render(<NodeGraph nodeId={ID_B} onSelect={onSelect} />)
    await waitFor(() => expect(getKnowledgeNeighbors).toHaveBeenCalledWith(ID_B, 1, false))
    // jsdom no mide los nodos (React Flow los deja con visibility:hidden
    // hasta medirlos) y *ByRole es muy lento en ese árbol: se usa el aria-label.
    const ts = await screen.findByLabelText("TypeScript, Tecnología, Pendiente")
    expect(ts.tagName).toBe("BUTTON")
    expect(screen.getByLabelText("Acme Corp, Empresa, Confirmado").getAttribute("aria-current")).toBe(
      "true",
    )
    expect(document.querySelectorAll(".react-flow__node")).toHaveLength(2)
    fireEvent.click(ts)
    expect(onSelect).toHaveBeenCalledWith(ID_A)
    // las relaciones quedan descritas también en texto accesible
    expect(screen.getByText(/Acme Corp usa la tecnología TypeScript/)).toBeTruthy()
  })

  it("cambia profundidad y rechazados", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors(), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    await screen.findByLabelText("TypeScript, Tecnología, Pendiente")
    fireEvent.click(screen.getByRole("radio", { name: "Profundidad 2" }))
    await waitFor(() => expect(getKnowledgeNeighbors).toHaveBeenLastCalledWith(ID_B, 2, false))
    fireEvent.click(screen.getByRole("switch", { name: "Mostrar rechazados" }))
    await waitFor(() => expect(getKnowledgeNeighbors).toHaveBeenLastCalledWith(ID_B, 2, true))
  })

  it("avisa si el vecindario está truncado", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: neighbors({ truncated: true }), error: null })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    expect(await screen.findByText(/Se muestran solo/)).toBeTruthy()
  })

  it("muestra el error", async () => {
    getKnowledgeNeighbors.mockResolvedValue({ data: null, error: "sin red" })
    render(<NodeGraph nodeId={ID_B} onSelect={vi.fn()} />)
    expect((await screen.findByRole("alert")).textContent).toContain("sin red")
  })
})

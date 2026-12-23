import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { listItem, ID_A } from "./fixtures.test-data"

const listKnowledgeNodes = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  listKnowledgeNodes: (q: unknown) => listKnowledgeNodes(q),
}))

const { NodeExplorer } = await import("./node-explorer")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("NodeExplorer", () => {
  it("lista nodos con estado, tipo, origen y relaciones; selecciona al pulsar", async () => {
    listKnowledgeNodes.mockResolvedValue({ data: { total: 1, items: [listItem()] }, error: null })
    const onSelect = vi.fn()
    render(<NodeExplorer selectedId={null} onSelect={onSelect} refreshKey={0} />)
    const item = await screen.findByRole("button", { name: /TypeScript/ })
    expect(item.textContent).toContain("Confirmado")
    expect(item.textContent).toContain("Tecnología")
    expect(item.textContent).toContain("Documento")
    expect(item.textContent).toContain("3 relaciones")
    fireEvent.click(item)
    expect(onSelect).toHaveBeenCalledWith(ID_A)
  })

  it("aplica búsqueda y filtros", async () => {
    listKnowledgeNodes.mockResolvedValue({ data: { total: 0, items: [] }, error: null })
    render(<NodeExplorer selectedId={null} onSelect={vi.fn()} refreshKey={0} />)
    await screen.findByText(/No hay nodos/)
    fireEvent.change(screen.getByLabelText("Filtrar por estado"), { target: { value: "PENDING" } })
    fireEvent.change(screen.getByLabelText("Filtrar por capa"), { target: { value: "EPISODIC" } })
    fireEvent.change(screen.getByLabelText("Filtrar por tipo"), { target: { value: "Company" } })
    fireEvent.change(screen.getByLabelText("Buscar en el cerebro"), { target: { value: "acme" } })
    await waitFor(() =>
      expect(listKnowledgeNodes).toHaveBeenLastCalledWith({
        q: "acme",
        type: "Company",
        status: "PENDING",
        layer: "EPISODIC",
        limit: 20,
        offset: 0,
      }),
    )
  })

  it("pagina", async () => {
    listKnowledgeNodes.mockResolvedValue({
      data: { total: 45, items: [listItem()] },
      error: null,
    })
    render(<NodeExplorer selectedId={null} onSelect={vi.fn()} refreshKey={0} />)
    await screen.findByText(/1–20 de 45/)
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }))
    await waitFor(() =>
      expect(listKnowledgeNodes).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20 })),
    )
  })

  it("muestra el error", async () => {
    listKnowledgeNodes.mockResolvedValue({ data: null, error: "caído" })
    render(<NodeExplorer selectedId={null} onSelect={vi.fn()} refreshKey={0} />)
    expect((await screen.findByRole("alert")).textContent).toContain("caído")
  })
})

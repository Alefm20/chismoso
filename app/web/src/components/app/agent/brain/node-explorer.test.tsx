import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { listItem, summary, ID_A, ID_B, ID_C } from "./fixtures.test-data"

const listKnowledgeNodes = vi.fn()
const getKnowledgeNeighbors = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  listKnowledgeNodes: (q: unknown) => listKnowledgeNodes(q),
  getKnowledgeNeighbors: (...args: unknown[]) => getKnowledgeNeighbors(...args),
}))

const { NodeExplorer } = await import("./node-explorer")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const show = (over: Partial<Parameters<typeof NodeExplorer>[0]> = {}) =>
  render(<NodeExplorer selectedId={null} onSelect={vi.fn()} refreshKey={0} types={["PRODUCT", "Plan", "COSA_NUEVA"]} {...over} />)
const list = (items: unknown[], total = items.length) => ({ data: { items, total }, error: null })

describe("NodeExplorer", () => {
  it("lista los datos con estado, tipo, origen y relaciones, y abre el que se pulsa", async () => {
    listKnowledgeNodes.mockResolvedValue(list([listItem({ origin: "USER" }), listItem({ id: ID_B, type: "COSA_NUEVA", label: "Algo" })]))
    const onSelect = vi.fn()
    show({ onSelect })
    const item = await screen.findByRole("button", { name: /Panel 550 W/ })
    for (const text of ["Confirmado", "Producto", "Una persona", "3 relaciones"]) expect(item.textContent).toContain(text)
    expect(screen.getByRole("button", { name: /Algo/ }).textContent).toContain("Otro dato")
    fireEvent.click(item)
    expect(onSelect).toHaveBeenCalledWith(ID_A)
  })

  it("busca y filtra con los selectores comunes", async () => {
    listKnowledgeNodes.mockResolvedValue(list([]))
    show()
    await screen.findByText(/No hay nada con estos filtros|Todavía no hay nada/)
    await pickOption(/^Estado/, "Por confirmar")
    await pickOption(/^Apartado/, "Lo que ha pasado")
    await pickOption(/^Tipo/, "Plan")
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar en la memoria" }), { target: { value: " solar " } })
    await waitFor(() =>
      expect(listKnowledgeNodes).toHaveBeenLastCalledWith({ q: "solar", type: "Plan", status: "PENDING", layer: "EPISODIC", limit: 20, offset: 0 }),
    )
    expect(document.querySelector("select:not([aria-hidden])")).toBeNull()
  })

  it("solo ofrece los tipos que hay, por grupos y sin códigos", async () => {
    listKnowledgeNodes.mockResolvedValue(list([]))
    show()
    fireEvent.click(await screen.findByRole("combobox", { name: /^Tipo/ }))
    expect(await screen.findByRole("group", { name: "Productos" })).toBeTruthy()
    expect(screen.getByRole("group", { name: "Actividad" })).toBeTruthy()
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Todos", "Producto", "Plan"])
  })

  it("filtra por competencia con lo que se relaciona con ella", async () => {
    listKnowledgeNodes.mockImplementation(async (q: { type?: string }) =>
      q.type === "COMPETITOR" ? list([listItem({ id: ID_C, type: "COMPETITOR", label: "Solar Demo" })]) : list([listItem({ label: "Uno cualquiera" })]),
    )
    getKnowledgeNeighbors.mockResolvedValue({
      data: {
        center: ID_C,
        nodes: [
          { ...summary({ id: ID_C, type: "COMPETITOR", label: "Solar Demo" }), depth: 0, x: 0, y: 0 },
          { ...summary(), depth: 1, x: 0, y: 0 },
          { ...summary({ id: ID_B, label: "Plan de precios", type: "Plan" }), depth: 1, x: 0, y: 0 },
        ],
        edges: [],
        truncated: true,
      },
      error: null,
    })
    show({ types: ["COMPETITOR", "PRODUCT", "Plan"] })
    expect(screen.queryByRole("combobox", { name: /^Mercado/ })).toBeNull()
    await screen.findByRole("combobox", { name: /^Competencia/ })
    await pickOption(/^Competencia/, "Solar Demo")
    expect(await screen.findByRole("button", { name: /Panel 550 W/ })).toBeTruthy()
    expect(getKnowledgeNeighbors).toHaveBeenLastCalledWith(ID_C, 1, true)
    expect(screen.queryByRole("button", { name: /Uno cualquiera|Solar Demo,/ })).toBeNull()
    expect(screen.getByText(/más cercanos/)).toBeTruthy()
    await pickOption(/^Tipo/, "Plan")
    await waitFor(() => expect(screen.queryByRole("button", { name: /Panel 550 W/ })).toBeNull())
    expect(screen.getByRole("button", { name: /Plan de precios/ })).toBeTruthy()
  })

  it("pagina, y vuelve a la última página si la suya se queda vacía", async () => {
    listKnowledgeNodes.mockResolvedValue(list([listItem()], 45))
    const { rerender } = show()
    await screen.findByText(/1–20 de 45/)
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }))
    await waitFor(() => expect(listKnowledgeNodes).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20 })))
    listKnowledgeNodes.mockImplementation(async (q: { offset: number }) => (q.offset === 0 ? list([listItem({ label: "La primera" })], 20) : list([], 20)))
    rerender(<NodeExplorer selectedId={null} onSelect={vi.fn()} refreshKey={1} types={[]} />)
    expect(await screen.findByRole("button", { name: /La primera/ })).toBeTruthy()
  })

  it("dice el error y deja reintentar; sin permiso, lo dice", async () => {
    listKnowledgeNodes.mockResolvedValue({ data: null, error: "caído", status: 500 })
    show()
    expect((await screen.findByRole("alert")).textContent).toContain("caído")
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy()
    cleanup()
    listKnowledgeNodes.mockResolvedValue({ data: null, error: "no", status: 403 })
    show()
    expect(await screen.findByText("No tienes permiso para ver esto")).toBeTruthy()
  })
})

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { overview, ID_B } from "./fixtures.test-data"

const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))
const rebuildKnowledge = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({ rebuildKnowledge: () => rebuildKnowledge() }))
const toast = { success: vi.fn(), error: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { OverviewPanel } = await import("./overview-panel")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("OverviewPanel", () => {
  it("muestra KPIs, capas, tipos, ledger y exportación", () => {
    render(<OverviewPanel overview={overview} onOpenNode={vi.fn()} onRebuilt={vi.fn()} />)
    const kpis = screen.getByRole("list", { name: "Indicadores del cerebro" })
    expect(within(kpis).getByText("42")).toBeTruthy()
    expect(within(kpis).getByText("57")).toBeTruthy()
    // pendientes de validar = PENDING + INFERRED
    expect(within(kpis).getByText("Pendientes de validar").nextSibling?.textContent).toBe("8")
    expect(screen.getByText(/Qué sabemos/)).toBeTruthy()
    expect(screen.getByRole("cell", { name: "Tecnología" })).toBeTruthy()
    expect(screen.getByText("Fallidos").nextSibling?.textContent).toBe("1")
    const link = screen.getByRole("link", { name: /Exportar graph.json/ })
    expect(link.getAttribute("href")).toBe("/api/knowledge/export")
    expect(screen.getByRole("img", { name: /Evolución de 30 días/ })).toBeTruthy()
  })

  it("abre el nodo al pulsar una actualización reciente", () => {
    const onOpenNode = vi.fn()
    render(<OverviewPanel overview={overview} onOpenNode={onOpenNode} onRebuilt={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /Acme Corp/ }))
    expect(onOpenNode).toHaveBeenCalledWith(ID_B)
  })

  it("reconstruye el cerebro con toast y refresco", async () => {
    rebuildKnowledge.mockResolvedValue({ data: { nodes: 40, edges: 50, obsoleted: 2 }, error: null })
    const onRebuilt = vi.fn()
    render(<OverviewPanel overview={overview} onOpenNode={vi.fn()} onRebuilt={onRebuilt} />)
    fireEvent.click(screen.getByRole("button", { name: /Reconstruir cerebro/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(refresh).toHaveBeenCalled()
    expect(onRebuilt).toHaveBeenCalled()
  })

  it("muestra el error si la reconstrucción falla", async () => {
    rebuildKnowledge.mockResolvedValue({ data: null, error: "boom" })
    render(<OverviewPanel overview={overview} onOpenNode={vi.fn()} onRebuilt={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /Reconstruir cerebro/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("boom")))
  })

  it("muestra estado vacío si no hay nodos", () => {
    render(
      <OverviewPanel
        overview={{ ...overview, totals: { nodes: 0, edges: 0 }, recent: [], byType: [] }}
        onOpenNode={vi.fn()}
        onRebuilt={vi.fn()}
      />,
    )
    expect(screen.getByText(/El cerebro todavía está vacío/)).toBeTruthy()
  })
})

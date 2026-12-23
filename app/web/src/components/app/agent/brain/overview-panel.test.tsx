import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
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

const EDITOR = ["cerebro.ver", "cerebro.editar"]
const show = (permissions = EDITOR, over: Partial<Parameters<typeof OverviewPanel>[0]> = {}) =>
  render(
    <PermissionsProvider permissions={permissions}>
      <OverviewPanel overview={overview} onOpenNode={vi.fn()} onRebuilt={vi.fn()} {...over} />
    </PermissionsProvider>,
  )

describe("OverviewPanel", () => {
  it("dice que los totales son lo que ve la persona", () => {
    const { container } = show()
    expect(screen.getByText(/solo lo que tú puedes ver/)).toBeTruthy()
    const kpis = screen.getByRole("list", { name: "Totales de lo que ves" })
    expect(within(kpis).getByText("Datos").nextSibling?.textContent).toBe("42")
    expect(within(kpis).getByText("Relaciones").nextSibling?.textContent).toBe("57")
    // por revisar = por confirmar + deducidos
    expect(within(kpis).getByText("Por revisar").nextSibling?.textContent).toBe("8")
    expect(container.textContent).not.toMatch(/\bnodos?\b|\bgrafo\b|cerebro|graph\.json/i)
    expect(screen.getByRole("link", { name: "Descargar una copia" }).getAttribute("href")).toBe("/api/knowledge/export")
  })

  it("el recuento por tipo va en una tabla, por grupos y sin códigos", () => {
    const byType = [...overview.byType, { ...overview.byType[0], type: "RARO_A", total: 2 }, { ...overview.byType[0], type: "RARO_B", total: 3 }]
    show(EDITOR, { overview: { ...overview, byType } })
    const table = screen.getByRole("table", { name: "Datos que ves, por tipo y estado" })
    expect(within(table).getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["Mercado", "Competencia", "Productos", "Producto", "Otros", "Otro dato"])
    expect(within(table).getByRole("row", { name: /^Otro dato 5/ })).toBeTruthy()
    expect(table.textContent).not.toContain("RARO")
  })

  it("las novedades solo cuentan las propias, salvo con los dos permisos", () => {
    show()
    expect(screen.getByText(/Solo cuenta las tuyas/)).toBeTruthy()
    cleanup()
    show([...EDITOR, "ia.aprobar"])
    expect(screen.queryByText(/Solo cuenta las tuyas/)).toBeNull()
  })

  it("abre el dato al pulsar una actualización reciente", () => {
    const onOpenNode = vi.fn()
    show(EDITOR, { onOpenNode })
    fireEvent.click(screen.getByRole("button", { name: /Solar Demo/ }))
    expect(onOpenNode).toHaveBeenCalledWith(ID_B)
  })

  it("solo quien puede cambiar la memoria la pone al día", () => {
    show(["cerebro.ver"])
    expect(screen.queryByRole("button", { name: /Poner al día/ })).toBeNull()
  })

  it.each([
    [{ nodes: 3, edges: 5, obsoleted: 2 }, "Memoria al día: 3 datos nuevos para ti y 2 que ya no valen."],
    [{ nodes: 1, edges: 0, obsoleted: 0 }, "Memoria al día: 1 dato nuevo para ti."],
    [{ nodes: 0, edges: 0, obsoleted: 0 }, "Memoria al día: nada nuevo para ti."],
    [{ nodes: -2, edges: -1, obsoleted: 0 }, "Memoria al día: nada nuevo para ti."],
  ])("al ponerla al día con %o lo cuenta bien", async (data, message) => {
    rebuildKnowledge.mockResolvedValue({ data, error: null })
    const onRebuilt = vi.fn()
    show(EDITOR, { onRebuilt })
    fireEvent.click(screen.getByRole("button", { name: /Poner al día/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message))
    expect(refresh).toHaveBeenCalled()
    expect(onRebuilt).toHaveBeenCalled()
  })

  it("dice el error si no se pudo poner al día", async () => {
    rebuildKnowledge.mockResolvedValue({ data: null, error: "boom" })
    show()
    fireEvent.click(screen.getByRole("button", { name: /Poner al día/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("boom")))
  })

  it("sin datos, lo dice", () => {
    show(["cerebro.ver"], { overview: { ...overview, totals: { nodes: 0, edges: 0 }, recent: [], byType: [] } })
    expect(screen.getByText("Todavía no hay nada que enseñarte")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

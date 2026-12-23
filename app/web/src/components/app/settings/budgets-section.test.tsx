import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

const updateSystemSettings = vi.fn<(input: unknown) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/system-settings", () => ({ updateSystemSettings }))
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { BudgetsSection } = await import("./budgets-section")

const budgets = { claudeRunsPerDay: 10, tokensPerDay: 100000, draftsPerDay: 5, searchesPerDay: 20 }

afterEach(() => {
  cleanup()
  updateSystemSettings.mockClear()
})

describe("BudgetsSection", () => {
  it("rechaza en el cliente un presupuesto negativo sin llamar a la action", async () => {
    render(<BudgetsSection budgets={budgets} />)
    fireEvent.change(screen.getByLabelText("Borradores al día"), { target: { value: "-1" } })
    expect(screen.getByText("Debe ser un entero mayor o igual que 0.")).toBeTruthy()
    const form = screen.getByRole("button", { name: "Guardar presupuestos" }).closest("form")!
    await act(async () => {
      fireEvent.submit(form)
    })
    expect(updateSystemSettings).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalled()
  })

  it("guardar envía solo el delta", async () => {
    render(<BudgetsSection budgets={budgets} />)
    fireEvent.change(screen.getByLabelText("Búsquedas al día"), { target: { value: "30" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar presupuestos" }))
    })
    expect(updateSystemSettings).toHaveBeenCalledWith({ budgets: { searchesPerDay: 30 } })
  })
})

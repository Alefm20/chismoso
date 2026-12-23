import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { GoalsTab } from "./goals-tab"
import type { AgentGoal } from "@/lib/api/autonomy-types"
import * as actions from "@/server-actions/agent-goals"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/server-actions/agent-goals", () => ({
  createGoal: vi.fn(async () => ({ error: null })),
  pauseGoal: vi.fn(async () => ({ error: null })),
  resumeGoal: vi.fn(async () => ({ error: null })),
  stopGoal: vi.fn(async () => ({ error: null })),
}))

const goal = (status: AgentGoal["status"], id: string = status): AgentGoal => ({
  id,
  kind: "JOBS",
  title: `Objetivo ${status}`,
  description: null,
  targetCount: 5,
  progressCount: 2,
  status,
  searchDefinitionIds: [],
  createdAt: "2026-11-27T10:00:00Z",
  updatedAt: "2026-11-27T10:00:00Z",
  stoppedAt: null,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function row(title: string) {
  return within(screen.getByText(title).closest("li")!)
}

describe("GoalsTab", () => {
  it("muestra los botones según el estado", () => {
    render(<GoalsTab goals={[goal("ACTIVE"), goal("PAUSED"), goal("STOPPED"), goal("COMPLETED")]} searches={[]} />)
    const a = row("Objetivo ACTIVE")
    expect(a.getByRole("button", { name: "Pausar" })).toBeTruthy()
    expect(a.queryByRole("button", { name: "Reanudar" })).toBeNull()
    expect(a.getByRole("button", { name: "Detener" })).toBeTruthy()
    expect(a.getByText(/2\/5/)).toBeTruthy()
    const p = row("Objetivo PAUSED")
    expect(p.queryByRole("button", { name: "Pausar" })).toBeNull()
    expect(p.getByRole("button", { name: "Reanudar" })).toBeTruthy()
    expect(p.getByRole("button", { name: "Detener" })).toBeTruthy()
    for (const t of ["Objetivo STOPPED", "Objetivo COMPLETED"]) {
      expect(row(t).queryAllByRole("button")).toHaveLength(0)
    }
  })

  it("pausar llama a la action con el id", async () => {
    render(<GoalsTab goals={[goal("ACTIVE", "g1")]} searches={[]} />)
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }))
    await waitFor(() => expect(actions.pauseGoal).toHaveBeenCalledWith("g1"))
  })

  it("detener pide confirmación antes de llamar a la action", async () => {
    render(<GoalsTab goals={[goal("ACTIVE", "g1")]} searches={[]} />)
    fireEvent.click(screen.getByRole("button", { name: "Detener" }))
    expect(actions.stopGoal).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar detener" }))
    await waitFor(() => expect(actions.stopGoal).toHaveBeenCalledWith("g1"))
  })

  it("cancelar la confirmación no detiene", async () => {
    render(<GoalsTab goals={[goal("ACTIVE", "g1")]} searches={[]} />)
    fireEvent.click(screen.getByRole("button", { name: "Detener" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    expect(actions.stopGoal).not.toHaveBeenCalled()
  })

  it("el formulario crea el objetivo con las búsquedas elegidas", async () => {
    render(<GoalsTab goals={[]} searches={[{ id: "s1", name: "Backend Madrid" }]} />)
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "CLIENT" } })
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Tres clientes" } })
    fireEvent.change(screen.getByLabelText("Meta (opcional)"), { target: { value: "3" } })
    fireEvent.click(screen.getByLabelText("Backend Madrid"))
    fireEvent.click(screen.getByRole("button", { name: "Crear objetivo" }))
    await waitFor(() =>
      expect(actions.createGoal).toHaveBeenCalledWith({
        kind: "CLIENT",
        title: "Tres clientes",
        description: undefined,
        targetCount: 3,
        searchDefinitionIds: ["s1"],
      }),
    )
  })
})

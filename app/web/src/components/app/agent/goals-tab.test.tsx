import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { GoalsTab } from "./goals-tab"
import type { AgentGoal } from "@/lib/api/autonomy-types"
import * as actions from "@/server-actions/agent-goals"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/server-actions/agent-goals", () => ({
  createScheduledAgent: vi.fn(async () => ({ data: {}, error: null })),
  createGoal: vi.fn(async () => ({ error: null })),
  pauseGoal: vi.fn(async () => ({ error: null })),
  resumeGoal: vi.fn(async () => ({ error: null })),
  stopGoal: vi.fn(async () => ({ error: null })),
}))

const goal = (status: AgentGoal["status"], id: string = status): AgentGoal => ({
  id,
  kind: "CLIENT",
  title: `Objetivo ${status}`,
  description: null,
  targetCount: 5,
  progressCount: 2,
  status,
  createdAt: "2026-11-27T10:00:00Z",
  updatedAt: "2026-11-27T10:00:00Z",
  stoppedAt: null,
})

const agent: AgentGoal = {
  ...goal("PAUSED", "a1"), kind: "VIGILAR_PRECIOS", title: "Vigilar paneles", targetCount: null, schedule: { hour: 9, weekdays: [1, 2, 3, 4, 5, 6, 7] }, params: { minChangePct: 5 },
  pausedReason: "a quien lo creó le falta el permiso «Ver ofertas del mercado»", createdBy: { id: "u1", name: "Vera" }, nextRunAt: null,
  lastRun: { id: "r1", window: "2026-12-22", status: "SKIPPED", summary: null, error: "sin presupuesto", startedAt: "2026-12-22T14:00:00Z", finishedAt: "2026-12-22T14:01:00Z" },
}
const ALL = ["ia.usar", "ia.configurar", "ofertas.ver", "competidores.ver"]
const show = (goals: AgentGoal[], permissions = ALL) => render(<PermissionsProvider permissions={permissions}><GoalsTab goals={goals} /></PermissionsProvider>)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function row(title: string) {
  return within(screen.getByText(title).closest("li")!)
}

describe("GoalsTab", () => {
  it("muestra los botones según el estado", () => {
    show([goal("ACTIVE"), goal("PAUSED"), goal("STOPPED"), goal("COMPLETED")])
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
    show([goal("ACTIVE", "g1")])
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }))
    await waitFor(() => expect(actions.pauseGoal).toHaveBeenCalledWith("g1"))
  })

  it("detener pide confirmación antes de llamar a la action", async () => {
    show([goal("ACTIVE", "g1")])
    fireEvent.click(screen.getByRole("button", { name: "Detener" }))
    expect(actions.stopGoal).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar detener" }))
    await waitFor(() => expect(actions.stopGoal).toHaveBeenCalledWith("g1"))
  })

  it("cancelar la confirmación no detiene", async () => {
    show([goal("ACTIVE", "g1")])
    fireEvent.click(screen.getByRole("button", { name: "Detener" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    expect(actions.stopGoal).not.toHaveBeenCalled()
  })

  it("el formulario crea el objetivo con su meta", async () => {
    show([])
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Tres informes" } })
    fireEvent.change(screen.getByLabelText("Meta (opcional)"), { target: { value: "3" } })
    fireEvent.click(screen.getByRole("button", { name: "Crear objetivo" }))
    await waitFor(() =>
      expect(actions.createGoal).toHaveBeenCalledWith({
        title: "Tres informes",
        description: undefined,
        targetCount: 3,
      }),
    )
  })

  it("un agente programado dice cuándo trabaja, con permisos de quién, y por qué se paró", () => {
    show([agent])
    const a = row("Vigilar paneles")
    expect(a.getByText(/todos los días a las 09:00.*cambios del 5 % o más/)).toBeTruthy()
    expect(a.getByText(/En pausa porque a quien lo creó le falta el permiso/)).toBeTruthy()
    expect(a.getByText("Trabaja con los permisos de Vera.")).toBeTruthy()
    expect(a.getByRole("link").getAttribute("href")).toBe("/agent?tab=runs&run=r1")
    expect(a.getByRole("button", { name: "Reanudar" })).toBeTruthy()
  })

  it("sin permiso para configurar la IA se mira pero no se toca", () => {
    show([agent, goal("ACTIVE")], ["ia.usar"])
    expect(screen.getByText("Vigilar paneles")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.queryByLabelText("Título")).toBeNull()
  })

  it("crea un agente con su horario, y solo ofrece los tipos que su rol permite", async () => {
    show([])
    fireEvent.click(screen.getByRole("button", { name: "Nuevo agente" }))
    expect(await screen.findByText(/No puedes crear: Informe semanal, Reparar canales/)).toBeTruthy()
    fireEvent.click(screen.getByRole("checkbox", { name: "domingo" }))
    fireEvent.change(screen.getByLabelText("Cambio mínimo (%)"), { target: { value: "7,5" } })
    fireEvent.click(screen.getByRole("button", { name: "Crear agente" }))
    await waitFor(() =>
      expect(actions.createScheduledAgent).toHaveBeenCalledWith({
        kind: "VIGILAR_PRECIOS", title: "Vigilar precios", description: undefined, schedule: { hour: 9, weekdays: [1, 2, 3, 4, 5, 6] },
        budget: { maxTurns: 15, tokensPerDay: 100000 }, params: { minChangePct: 7.5 },
      }),
    )
  })

  it("sin ningún día no se envía", async () => {
    show([])
    fireEvent.click(screen.getByRole("button", { name: "Nuevo agente" }))
    await screen.findByRole("dialog")
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box)
    fireEvent.click(screen.getByRole("button", { name: "Crear agente" }))
    expect(await screen.findByText("Elige al menos un día")).toBeTruthy()
    expect(actions.createScheduledAgent).not.toHaveBeenCalled()
  })
})

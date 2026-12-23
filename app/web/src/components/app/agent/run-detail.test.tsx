import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { RunDetail } from "./run-detail"
import type { AgentRunDetail } from "@/lib/api/autonomy-types"
import * as actions from "@/server-actions/agent-goals"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/server-actions/agent-goals", () => ({
  decideSuggestion: vi.fn<(...a: unknown[]) => Promise<{ error: string | null; status?: string }>>(async () => ({ error: null })),
}))

const run: AgentRunDetail = {
  id: "r1",
  goalId: "g1",
  backgroundTaskId: null,
  window: "2026-11-27T08",
  status: "COMPLETED",
  summary: "Revisé dos fuentes.",
  error: null,
  claudeCalls: 1,
  tokensUsed: 1200,
  createdAt: "2026-11-27T08:00:00Z",
  startedAt: null,
  finishedAt: null,
  goal: {
    id: "g1", kind: "CLIENT", title: "Vigilar precios", description: null, targetCount: 3,
    progressCount: 1, status: "ACTIVE", createdAt: "", updatedAt: "", stoppedAt: null,
  },
  steps: [
    { id: "s2", runId: "r1", order: 2, kind: "searches", status: "FAILED", input: null, output: null, error: "fuente caída", startedAt: null, finishedAt: null },
    {
      id: "s4", runId: "r1", order: 4, kind: "claude", status: "DONE", input: null, error: null, startedAt: null, finishedAt: null,
      output: {
        summary: "Resumen de Claude",
        suggestions: [
          { type: "other", title: "Leer el informe", reason: "Es nuevo", refs: {}, status: "PENDING" },
          { type: "other", title: "Revisar perfil", reason: "Faltan datos", refs: {} },
          { type: "other", title: "Ya decidida", reason: "x", refs: {}, status: "DISMISSED" },
          { type: "other", title: "Guardar fuente", reason: "r", refs: { sourceId: "c1" }, status: "PENDING", proposalId: "p1" },
          { type: "other", title: "Ampliar fuente", reason: "r", refs: { sourceId: "c2" }, status: "EXPIRED", proposalId: "p2" },
          { type: "other", title: "Repetir lectura", reason: "r", refs: {}, status: "FAILED", proposalId: "p3" },
        ],
      },
    },
  ],
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const show = (r: AgentRunDetail, permissions = ["ia.usar", "ia.aprobar"]) => render(<PermissionsProvider permissions={permissions}><RunDetail run={r} /></PermissionsProvider>)
const item = (title: string) => within(screen.getByText(title).closest("li")!)

describe("RunDetail", () => {
  it("muestra pasos, errores y resumen", () => {
    show(run)
    expect(screen.getByText("Revisé dos fuentes.")).toBeTruthy()
    expect(screen.getByText("Error: fuente caída")).toBeTruthy()
    expect(screen.getByText("Resumen de Claude")).toBeTruthy()
  })

  it("aceptar llama con el índice correcto", async () => {
    show(run)
    fireEvent.click(item("Leer el informe").getByRole("button", { name: "Aceptar" }))
    await waitFor(() => expect(actions.decideSuggestion).toHaveBeenCalledWith("r1", 0, "ACCEPTED"))
  })

  it("descartar llama con el índice correcto", async () => {
    show(run)
    fireEvent.click(item("Revisar perfil").getByRole("button", { name: "Descartar" }))
    await waitFor(() => expect(actions.decideSuggestion).toHaveBeenCalledWith("r1", 1, "DISMISSED"))
  })

  it("una sugerencia ya decidida no muestra botones", () => {
    show(run)
    const decided = item("Ya decidida")
    expect(decided.queryAllByRole("button")).toHaveLength(0)
    expect(decided.getByText("Descartada")).toBeTruthy()
  })

  it("con propuesta, el botón dice qué ejecuta y enlaza a Aprobaciones pendientes", () => {
    show(run)
    const it = item("Guardar fuente")
    expect(it.getByRole("button", { name: "Aceptar y ejecutar" })).toBeTruthy()
    expect(it.getByRole("link", { name: "Ver en Aprobaciones pendientes" }).getAttribute("href")).toBe("/agent?tab=approvals")
  })

  it("usa el estado que devuelve la API, no el que pidió (FAILED)", async () => {
    vi.mocked(actions.decideSuggestion).mockResolvedValueOnce({ error: null, status: "FAILED" })
    show(run)
    fireEvent.click(item("Guardar fuente").getByRole("button", { name: "Aceptar y ejecutar" }))
    await waitFor(() => expect(item("Guardar fuente").getByText("Falló")).toBeTruthy())
  })

  it("EXPIRED y FAILED se etiquetan y no ofrecen botones", () => {
    show(run)
    const expired = item("Ampliar fuente")
    expect(expired.getByText("Caducada")).toBeTruthy()
    expect(expired.queryAllByRole("button")).toHaveLength(0)
    const failed = item("Repetir lectura")
    expect(failed.getByText("Falló")).toBeTruthy()
    expect(failed.queryAllByRole("button")).toHaveLength(0)
  })

  it("quien no aprueba ve las sugerencias sin botones que den error", () => {
    show(run, ["ia.usar"])
    expect(screen.queryByRole("button")).toBeNull()
    expect(item("Leer el informe").getByText("Espera a quien aprueba.")).toBeTruthy()
  })
})

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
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
  summary: "Encontré dos ofertas.",
  error: null,
  claudeCalls: 1,
  tokensUsed: 1200,
  createdAt: "2026-11-27T08:00:00Z",
  startedAt: null,
  finishedAt: null,
  goal: {
    id: "g1", kind: "JOBS", title: "Empleo backend", description: null, targetCount: 3,
    progressCount: 1, status: "ACTIVE", searchDefinitionIds: [], createdAt: "", updatedAt: "", stoppedAt: null,
  },
  steps: [
    { id: "s2", runId: "r1", order: 2, kind: "searches", status: "FAILED", input: null, output: null, error: "fuente caída", startedAt: null, finishedAt: null },
    {
      id: "s4", runId: "r1", order: 4, kind: "claude", status: "DONE", input: null, error: null, startedAt: null, finishedAt: null,
      output: {
        summary: "Resumen de Claude",
        suggestions: [
          { type: "apply", title: "Postular a Acme", reason: "Encaja", refs: { opportunityId: "o1" }, status: "PENDING" },
          { type: "other", title: "Revisar perfil", reason: "Faltan datos", refs: {} },
          { type: "draft_outreach", title: "Ya decidida", reason: "x", refs: {}, status: "DISMISSED" },
          { type: "create_company_target", title: "Crear Acme", reason: "r", refs: { companyId: "c1" }, status: "PENDING", proposalId: "p1" },
          { type: "enrich_company", title: "Enriquecer Beta", reason: "r", refs: { companyId: "c2" }, status: "EXPIRED", proposalId: "p2" },
          { type: "run_osm_search", title: "Buscar en Madrid", reason: "r", refs: { zone: "Madrid" }, status: "FAILED", proposalId: "p3" },
        ],
      },
    },
  ],
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const item = (title: string) => within(screen.getByText(title).closest("li")!)

describe("RunDetail", () => {
  it("muestra pasos, errores y resumen", () => {
    render(<RunDetail run={run} />)
    expect(screen.getByText("Encontré dos ofertas.")).toBeTruthy()
    expect(screen.getByText("Error: fuente caída")).toBeTruthy()
    expect(screen.getByText("Resumen de Claude")).toBeTruthy()
  })

  it("aceptar llama con el índice correcto y enlaza a la página existente", async () => {
    render(<RunDetail run={run} />)
    fireEvent.click(item("Postular a Acme").getByRole("button", { name: "Aceptar" }))
    await waitFor(() => expect(actions.decideSuggestion).toHaveBeenCalledWith("r1", 0, "ACCEPTED"))
    const link = await screen.findByRole("link", { name: "Ir a Oportunidades" })
    expect(link.getAttribute("href")).toBe("/opportunities")
  })

  it("descartar llama con el índice correcto", async () => {
    render(<RunDetail run={run} />)
    fireEvent.click(item("Revisar perfil").getByRole("button", { name: "Descartar" }))
    await waitFor(() => expect(actions.decideSuggestion).toHaveBeenCalledWith("r1", 1, "DISMISSED"))
  })

  it("una sugerencia ya decidida no muestra botones", () => {
    render(<RunDetail run={run} />)
    const decided = item("Ya decidida")
    expect(decided.queryAllByRole("button")).toHaveLength(0)
    expect(decided.getByText("Descartada")).toBeTruthy()
  })

  it("con propuesta, el botón dice qué ejecuta y enlaza a Aprobaciones pendientes", () => {
    render(<RunDetail run={run} />)
    const it = item("Crear Acme")
    expect(it.getByRole("button", { name: "Aceptar y crear objetivo" })).toBeTruthy()
    expect(it.getByRole("link", { name: "Ver en Aprobaciones pendientes" }).getAttribute("href")).toBe("/agent?tab=approvals")
  })

  it("usa el estado que devuelve la API, no el que pidió (FAILED)", async () => {
    vi.mocked(actions.decideSuggestion).mockResolvedValueOnce({ error: null, status: "FAILED" })
    render(<RunDetail run={run} />)
    fireEvent.click(item("Crear Acme").getByRole("button", { name: "Aceptar y crear objetivo" }))
    await waitFor(() => expect(item("Crear Acme").getByText("Falló")).toBeTruthy())
  })

  it("EXPIRED y FAILED se etiquetan y no ofrecen botones", () => {
    render(<RunDetail run={run} />)
    const expired = item("Enriquecer Beta")
    expect(expired.getByText("Caducada")).toBeTruthy()
    expect(expired.queryAllByRole("button")).toHaveLength(0)
    const failed = item("Buscar en Madrid")
    expect(failed.getByText("Falló")).toBeTruthy()
    expect(failed.queryAllByRole("button")).toHaveLength(0)
  })
})

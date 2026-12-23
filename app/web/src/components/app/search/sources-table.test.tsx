import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SourcesTable } from "./sources-table"
import type { JobSource } from "@/lib/api/search-types"

const testSource = vi.fn()
vi.mock("@/server-actions/search", () => ({
  toggleSourceEnabled: vi.fn(),
  testSource: (...args: unknown[]) => testSource(...args),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function source(overrides: Partial<JobSource>): JobSource {
  return {
    id: "s1",
    name: "RemoteOK",
    path: "PORTAL",
    access: "API",
    baseUrl: null,
    enabled: true,
    termsNotes: null,
    allowedTriggers: ["MANUAL", "AGENT"],
    executor: "WORKER",
    createdAt: "2026-11-23T00:00:00Z",
    health: "READY",
    lastCheckedAt: null,
    lastError: null,
    purposes: ["JOBS"],
    ...overrides,
  }
}

describe("SourcesTable · estado", () => {
  beforeEach(() => testSource.mockReset())
  afterEach(cleanup)

  it("muestra el estado de cada fuente y el motivo si no está disponible", () => {
    render(
      <SourcesTable
        sources={[
          source({}),
          source({ id: "s2", name: "OpenStreetMap", health: "UNAVAILABLE", lastError: "Overpass respondió 502" }),
          source({ id: "s3", name: "Portal X", health: "NO_CONNECTOR" }),
        ]}
      />,
    )
    expect(screen.getByText("Lista")).toBeTruthy()
    expect(screen.getByText("No disponible")).toBeTruthy()
    expect(screen.getByText("Overpass respondió 502")).toBeTruthy()
    expect(screen.getByText("Sin conector")).toBeTruthy()
  })

  it("Probar fuente llama a la acción y enseña el resultado", async () => {
    testSource.mockResolvedValue({ ok: true, health: "READY", results: 42, error: null })
    render(<SourcesTable sources={[source({})]} />)
    fireEvent.click(screen.getByRole("button", { name: "Probar RemoteOK" }))
    await waitFor(() => expect(testSource).toHaveBeenCalledWith("s1"))
  })

  it("no ofrece probar una fuente sin conector o del agente", () => {
    render(<SourcesTable sources={[source({ health: "NO_CONNECTOR" }), source({ id: "s2", name: "Web (agente)", health: "AGENT" })]} />)
    expect(screen.queryByRole("button", { name: /Probar/ })).toBeNull()
  })
})

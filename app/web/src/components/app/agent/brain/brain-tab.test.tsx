import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { overview } from "./fixtures.test-data"

const getKnowledgeOverview = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  getKnowledgeOverview: () => getKnowledgeOverview(),
  listKnowledgeNodes: async () => ({ data: { items: [], total: 0 }, error: null }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

const { BrainTab } = await import("./brain-tab")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("BrainTab", () => {
  it("sin permiso lo dice, y no ofrece reintentar", () => {
    render(<BrainTab overview={null} error="No tienes permiso" status={403} />)
    expect(screen.getByText("No tienes permiso para ver la memoria de la empresa")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("si falla la carga, se reintenta aquí mismo", async () => {
    getKnowledgeOverview.mockResolvedValue({ data: overview, error: null })
    render(<BrainTab overview={null} error="La API no responde" status={500} />)
    expect(screen.getByRole("alert").textContent).toContain("La API no responde")
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByRole("heading", { name: "Memoria de la empresa" })).toBeTruthy()
  })
})

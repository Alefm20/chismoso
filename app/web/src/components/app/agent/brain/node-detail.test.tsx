import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { detail, ID_A, ID_B, ID_C } from "./fixtures.test-data"

const getKnowledgeNode = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  getKnowledgeNode: (id: string) => getKnowledgeNode(id),
  curateKnowledgeNode: vi.fn(),
}))

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { NodeDetail } = await import("./node-detail")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("NodeDetail", () => {
  it("pide ayuda si no hay nodo seleccionado", () => {
    render(<NodeDetail nodeId={null} onNavigate={vi.fn()} refreshKey={0} onChanged={vi.fn()} />)
    expect(screen.getByText(/Selecciona un nodo/)).toBeTruthy()
  })

  it("muestra ficha, valor, referencia, relaciones, historial y procedencia", async () => {
    getKnowledgeNode.mockResolvedValue({ data: detail(), error: null })
    const onNavigate = vi.fn()
    render(<NodeDetail nodeId={ID_B} onNavigate={onNavigate} refreshKey={0} onChanged={vi.fn()} />)
    expect(await screen.findByRole("heading", { name: "Acme Corp" })).toBeTruthy()
    expect(getKnowledgeNode).toHaveBeenCalledWith(ID_B)
    expect(screen.getByText("Fintech")).toBeTruthy()
    expect(screen.getByText("80 %")).toBeTruthy()
    expect(
      screen.getByRole("link", { name: /Ver en la aplicación/ }).getAttribute("href"),
    ).toBe("/companies?q=Acme%20Corp")
    expect(screen.getByText(/usa la tecnología/)).toBeTruthy()
    expect(screen.getByText(/apunta a/)).toBeTruthy()
    expect(screen.getByText("Corregido")).toBeTruthy()
    expect(screen.getByText(/Lo propuso el agente/)).toBeTruthy()
    expect(screen.getByText("company.discovered")).toBeTruthy()
    expect(screen.getByText(/no se usa como hecho hasta que lo confirmes/)).toBeTruthy()
    expect(screen.getByRole("group", { name: "Acciones de curación" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /TypeScript/ }))
    expect(onNavigate).toHaveBeenCalledWith(ID_A)
    fireEvent.click(screen.getByRole("button", { name: /Yo/ }))
    expect(onNavigate).toHaveBeenCalledWith(ID_C)
  })

  it("muestra el error de carga", async () => {
    getKnowledgeNode.mockResolvedValue({ data: null, error: "No encontrado" })
    render(<NodeDetail nodeId={ID_B} onNavigate={vi.fn()} refreshKey={0} onChanged={vi.fn()} />)
    expect((await screen.findByRole("alert")).textContent).toContain("No encontrado")
  })
})

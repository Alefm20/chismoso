import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SessionProvider, type Me } from "@/lib/session/session-provider"
import { ANA, LUIS } from "@/lib/session/session.test-data"
import { detail, history, ID_A, ID_B, ID_C } from "./fixtures.test-data"

const getKnowledgeNode = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  getKnowledgeNode: (id: string) => getKnowledgeNode(id),
  curateKnowledgeNode: vi.fn(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { NodeDetail } = await import("./node-detail")

const as = (...permissions: string[]) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <SessionProvider me={{ user: { id: ANA, email: "ana@example.com", name: "Ana" }, permissions } as Me}>{children}</SessionProvider>
  }
const show = (permissions: string[] = ["cerebro.ver"], over: Partial<Parameters<typeof NodeDetail>[0]> = {}) =>
  render(<NodeDetail nodeId={ID_B} onNavigate={vi.fn()} refreshKey={0} onChanged={vi.fn()} {...over} />, { wrapper: as(...permissions) })

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("NodeDetail", () => {
  it("pide elegir un dato si no hay ninguno", () => {
    show([], { nodeId: null })
    expect(screen.getByText("Elige un dato de la lista")).toBeTruthy()
  })

  it("muestra la ficha en español, sin códigos internos", async () => {
    getKnowledgeNode.mockResolvedValue({ data: detail(), error: null })
    const onNavigate = vi.fn()
    const { container } = show(["cerebro.ver"], { onNavigate })
    expect(await screen.findByRole("heading", { name: "Solar Demo" })).toBeTruthy()
    for (const text of ["Competencia", "80 %", "La Habana", "Demo, Otra", "vende", "compite con", "Corregido", "Lo propuso el asistente"]) {
      expect(screen.getAllByText(text).length, text).toBeGreaterThan(0)
    }
    expect(container.textContent).not.toMatch(/COMPETITOR|Competitor|SELLS|KNOWLEDGE_|hasDelivery|brands|knowledge\./)

    fireEvent.click(screen.getByRole("button", { name: /Panel 550 W/ }))
    expect(onNavigate).toHaveBeenCalledWith(ID_A)
    fireEvent.click(screen.getByRole("button", { name: /Nuestra empresa/ }))
    expect(onNavigate).toHaveBeenCalledWith(ID_C)
  })

  it("los botones de curar, solo con cerebro.editar", async () => {
    getKnowledgeNode.mockResolvedValue({ data: detail(), error: null })
    show(["cerebro.ver"])
    await screen.findByRole("heading", { name: "Solar Demo" })
    expect(screen.queryByRole("group", { name: "Qué hacer con este dato" })).toBeNull()
    expect(screen.getByText(/hasta que alguien con permiso lo confirme/)).toBeTruthy()
    cleanup()
    show(["cerebro.ver", "cerebro.editar"])
    expect(await screen.findByRole("group", { name: "Qué hacer con este dato" })).toBeTruthy()
    expect(screen.getByText(/hasta que lo confirmes/)).toBeTruthy()
  })

  it("«Tú» solo en lo que hizo quien mira", async () => {
    getKnowledgeNode.mockResolvedValue({ data: detail({ history: [history({ id: "a", actorId: ANA }), history({ id: "b", actorId: LUIS })] }), error: null })
    show()
    expect(await screen.findByText(/^Tú ·/)).toBeTruthy()
    expect(screen.getByText(/^Otra persona ·/)).toBeTruthy()
  })

  it("un historial que solo trae el estado se entiende y no enseña su código", async () => {
    getKnowledgeNode.mockResolvedValue({ data: detail({ value: {}, history: [history({ before: { status: "PENDING" }, after: { status: "CONFIRMED" } })] }), error: null })
    const { container } = show()
    await screen.findByText("Antes")
    expect(container.textContent).toContain("Por confirmar")
    expect(container.textContent).not.toMatch(/PENDING|CONFIRMED/)
  })

  it("enlaza a su pantalla con permiso, y sin él no", async () => {
    getKnowledgeNode.mockResolvedValue({ data: detail({ type: "PRODUCT", refEntityType: "TenantProduct", refEntityId: ID_A }), error: null })
    show(["cerebro.ver", "catalogo.ver"])
    expect((await screen.findByRole("link", { name: "Ver el producto" })).getAttribute("href")).toBe(`/products/${ID_A}`)
    cleanup()
    show(["cerebro.ver"])
    await screen.findByRole("heading", { name: "Solar Demo" })
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("un tipo, un estado, un origen y una relación desconocidos no rompen la ficha", async () => {
    const d = detail({ type: "COSA_NUEVA", origin: "RARO" as never, status: "EXTRAÑO" as never, layer: "OTRA" as never })
    d.outgoing[0].relation = "HACE_ALGO"
    getKnowledgeNode.mockResolvedValue({ data: d, error: null })
    const { container } = show(["cerebro.ver", "cerebro.editar"])
    expect(await screen.findByText("Otro dato")).toBeTruthy()
    expect(container.textContent).not.toMatch(/COSA_NUEVA|RARO|EXTRAÑO|OTRA\b|HACE_ALGO/)
  })

  it("un 404 se explica y deja actualizar la lista", async () => {
    getKnowledgeNode.mockResolvedValue({ data: null, error: "nodo no encontrado", status: 404 })
    const onChanged = vi.fn()
    const { container } = show([], { onChanged })
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar la lista" }))
    expect(onChanged).toHaveBeenCalled()
    expect(container.textContent).not.toContain("nodo")
  })

  it("otro fallo se puede reintentar", async () => {
    getKnowledgeNode.mockResolvedValueOnce({ data: null, error: "sin red", status: 0 }).mockResolvedValue({ data: detail(), error: null })
    show()
    expect((await screen.findByRole("alert")).textContent).toContain("sin red")
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Solar Demo" })).toBeTruthy())
  })
})

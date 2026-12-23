import type React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render as renderBase, screen, waitFor } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { detail, ID_B } from "./fixtures.test-data"

const curateKnowledgeNode = vi.fn()
vi.mock("@/server-actions/knowledge", () => ({
  curateKnowledgeNode: (id: string, c: unknown) => curateKnowledgeNode(id, c),
}))
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))
const toast = { success: vi.fn(), error: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { CurationActions } = await import("./curation-actions")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const render = (ui: React.ReactElement, permissions = ["cerebro.editar"]) =>
  renderBase(ui, { wrapper: ({ children }) => <PermissionsProvider permissions={permissions}>{children}</PermissionsProvider> })
const names = () => screen.getAllByRole("button").map((b) => b.textContent?.trim())

describe("CurationActions", () => {
  it("solo muestra acciones con sentido para el estado", () => {
    const { rerender } = render(<CurationActions node={detail({ status: "INFERRED" })} onChanged={vi.fn()} />)
    expect(names()).toEqual(["Confirmar", "Corregir", "Rechazar"])
    rerender(<CurationActions node={detail({ status: "CONFIRMED" })} onChanged={vi.fn()} />)
    expect(names()).toEqual(["Corregir", "Marcar como obsoleto", "Rechazar"])
    rerender(<CurationActions node={detail({ status: "OBSOLETE" })} onChanged={vi.fn()} />)
    expect(names()).toEqual(["Confirmar"])
    rerender(<CurationActions node={detail({ status: "REJECTED" })} onChanged={vi.fn()} />)
    expect(names()).toEqual(["Confirmar", "Corregir"])
  })

  it("la raíz de la memoria no se cura", () => {
    render(<CurationActions node={detail({ status: "CONFIRMED", type: "Person" })} onChanged={vi.fn()} />)
    expect(screen.queryAllByRole("button")).toHaveLength(0)
  })

  it("sin cerebro.editar no hay ningún botón", () => {
    render(<CurationActions node={detail()} onChanged={vi.fn()} />, ["cerebro.ver", "ia.aprobar"])
    expect(screen.queryAllByRole("button")).toHaveLength(0)
  })

  it("un 404 se explica y actualiza la lista", async () => {
    curateKnowledgeNode.mockResolvedValue({ data: null, error: "nodo no encontrado", status: 404 })
    const onChanged = vi.fn()
    render(<CurationActions node={detail()} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/ya no está disponible para ti.*lista/))
    fireEvent.click(screen.getByRole("button", { name: "Corregir" }))
    fireEvent.click(await screen.findByRole("button", { name: "Guardar corrección" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("si corregir falla, el diálogo sigue abierto y lo dice", async () => {
    curateKnowledgeNode.mockResolvedValue({ data: null, error: "No se pudo", status: 500 })
    render(<CurationActions node={detail()} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "Corregir" }))
    fireEvent.click(await screen.findByRole("button", { name: "Guardar corrección" }))
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo")
  })

  it("confirma con toast y refresco", async () => {
    curateKnowledgeNode.mockResolvedValue({ data: detail({ status: "CONFIRMED" }), error: null })
    const onChanged = vi.fn()
    render(<CurationActions node={detail()} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(curateKnowledgeNode).toHaveBeenCalledWith(ID_B, { decision: "CONFIRM" })
    expect(toast.success).toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })

  it("rechaza y marca obsoleto", async () => {
    curateKnowledgeNode.mockResolvedValue({ data: detail(), error: null })
    const { rerender } = render(<CurationActions node={detail()} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "Rechazar" }))
    await waitFor(() => expect(curateKnowledgeNode).toHaveBeenCalledWith(ID_B, { decision: "REJECT" }))
    rerender(<CurationActions node={detail({ status: "CONFIRMED" })} onChanged={vi.fn()} />)
    // La acción anterior puede seguir en curso: hasta que acaba, el botón está desactivado.
    const obsolete = await screen.findByRole<HTMLButtonElement>("button", { name: "Marcar como obsoleto" })
    await waitFor(() => expect(obsolete.disabled).toBe(false))
    fireEvent.click(obsolete)
    await waitFor(() => expect(curateKnowledgeNode).toHaveBeenCalledWith(ID_B, { decision: "OBSOLETE" }))
  })

  it("corrige la etiqueta desde el diálogo", async () => {
    curateKnowledgeNode.mockResolvedValue({ data: detail(), error: null })
    render(<CurationActions node={detail()} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "Corregir" }))
    const input = await screen.findByLabelText("Texto")
    expect((input as HTMLInputElement).value).toBe("Solar Demo")
    fireEvent.change(input, { target: { value: "Solar Demo, S. A." } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }))
    await waitFor(() =>
      expect(curateKnowledgeNode).toHaveBeenCalledWith(ID_B, {
        decision: "CORRECT",
        label: "Solar Demo, S. A.",
      }),
    )
  })

  it("muestra toast de error y no refresca", async () => {
    curateKnowledgeNode.mockResolvedValue({ data: null, error: "Conflicto" })
    const onChanged = vi.fn()
    render(<CurationActions node={detail()} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Conflicto")))
    expect(onChanged).not.toHaveBeenCalled()
  })
})

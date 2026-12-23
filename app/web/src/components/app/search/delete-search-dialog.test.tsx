import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { DeleteSearchDialog } from "./delete-search-dialog"

const deleteSearch = vi.fn()
vi.mock("@/server-actions/search", () => ({
  deleteSearch: (...args: unknown[]) => deleteSearch(...args),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const definition = { id: "d1", name: "Restaurantes en Madrid" }

describe("DeleteSearchDialog", () => {
  beforeEach(() => deleteSearch.mockReset())
  afterEach(cleanup)

  it("pide confirmación y elimina la búsqueda", async () => {
    deleteSearch.mockResolvedValue({ error: null })
    render(<DeleteSearchDialog definition={definition} />)
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }))
    expect(screen.getByText(/no se puede deshacer/)).toBeTruthy()
    expect(deleteSearch).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Eliminar búsqueda" }))
    await waitFor(() => expect(deleteSearch).toHaveBeenCalledWith("d1"))
    await waitFor(() => expect(screen.queryByText(/no se puede deshacer/)).toBeNull())
  })

  it("si la API lo rechaza, muestra el motivo en el diálogo", async () => {
    deleteSearch.mockResolvedValue({ error: "la búsqueda tiene ejecuciones en curso; espera a que terminen" })
    render(<DeleteSearchDialog definition={definition} />)
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }))
    fireEvent.click(screen.getByRole("button", { name: "Eliminar búsqueda" }))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/en curso/))
  })
})

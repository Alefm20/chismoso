import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ErrorState } from "./error-state"
import { LoadingState } from "./loading-state"
import { PageHeader } from "./page-header"

afterEach(cleanup)

describe("estados", () => {
  it("PageHeader pinta título y acciones", () => {
    render(<PageHeader title="Catálogo" description="Productos" actions={<button>Nuevo</button>} />)
    expect(screen.getByRole("heading", { level: 1, name: "Catálogo" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Nuevo" })).toBeTruthy()
  })
  it("LoadingState anuncia la carga", () => {
    render(<LoadingState label="Cargando productos" />)
    expect(screen.getByRole("status").textContent).toContain("Cargando productos")
  })
  it("ErrorState reintenta", () => {
    const onRetry = vi.fn()
    render(<ErrorState onRetry={onRetry} />)
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(onRetry).toHaveBeenCalled()
  })
  it("ErrorState reintentando deshabilita el botón", () => {
    render(<ErrorState onRetry={vi.fn()} retrying />)
    expect((screen.getByRole("button", { name: "Reintentando…" }) as HTMLButtonElement).disabled).toBe(true)
  })
})

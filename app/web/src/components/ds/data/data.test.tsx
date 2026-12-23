import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FilterBar } from "./filter-bar"

afterEach(cleanup)

describe("FilterBar", () => {
  it("emite la búsqueda y limpia los filtros", () => {
    const onChange = vi.fn()
    const { rerender } = render(<FilterBar searchLabel="Buscar" values={{ q: "" }} onChange={onChange} />)
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar" }), { target: { value: "arroz" } })
    expect(onChange).toHaveBeenLastCalledWith({ q: "arroz" })
    expect(screen.queryByRole("button", { name: "Limpiar filtros" })).toBeNull()
    rerender(
      <FilterBar searchLabel="Buscar" values={{ q: "arroz", cat: "granos" }} onChange={onChange} selects={[{ id: "cat", label: "Categoría", options: [{ value: "granos", label: "Granos" }] }]} />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }))
    expect(onChange).toHaveBeenLastCalledWith({ q: "", cat: "" })
  })
})

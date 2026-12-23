import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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

  it("agrupa las opciones que traen grupo; las demás siguen sueltas", async () => {
    const options = [
      { value: "a", label: "Suelta" },
      { value: "b", label: "Panel", group: "Productos" },
      { value: "c", label: "Marca", group: "Productos" },
      { value: "d", label: "Plan", group: "Actividad" },
    ]
    render(<FilterBar values={{ q: "" }} onChange={vi.fn()} selects={[{ id: "type", label: "Tipo", options }]} />)
    fireEvent.click(screen.getByRole("combobox", { name: "Tipo: todos" }))
    const products = await screen.findByRole("group", { name: "Productos" })
    expect(within(products).getAllByRole("option").map((o) => o.textContent)).toEqual(["Panel", "Marca"])
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Todos", "Suelta", "Panel", "Marca", "Plan"])
  })
})
